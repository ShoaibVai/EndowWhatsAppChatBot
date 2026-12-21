const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/state.cjs');
require('../lib/spam.cjs');
require('../lib/contracts.cjs');
require('../lib/templates.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
require('../lib/outbound.cjs');
require('../lib/assignment.cjs');
require('../lib/notify.cjs');
require('../lib/engine.cjs');

const EG = globalThis.EG;
const E = EG.engine;
const L = EG.leadstate;
const V = EG.voice;
const A = EG.assignment;
const N = EG.notify;
const O = EG.outbound;

const NOW = 1700000000000;
const QUESTION = 'Can you explain the quantum physics syllabus at my local college?';

function turn(state, text, opts) {
  const o = opts || {};
  return E.runTurn({
    state: state,
    text: text,
    kind: 'text',
    extraction: o.extraction || { fields: {}, language: o.language || 'en', intent: o.intent || '', corrections: [] },
    jev: o.jev || {},
    isFirst: o.isFirst === true,
    chatId: o.chatId || '8801000000000@c.us',
    now: NOW,
    assignedCounselorId: o.assigned || '',
    complexCounselorId: o.complexId || '',
    complexCounselorName: o.counselorName || 'Nusrat Jahan',
    studentAge: o.age === undefined ? null : o.age,
    phoneFallback: o.phoneFallback || ''
  });
}

function withPhone(value) {
  const s = L.empty(NOW);
  s.fields.phone = { value: value, source: 'user_typed', confirmed: true, asked_at: 0, ask_count: 1, meta: {} };
  return s;
}

function counselor(id, email) {
  return {
    counselor_id: id,
    name: id,
    email: email || '',
    programs: ['*'],
    languages: ['en'],
    active: true,
    priority: 10,
    last_assigned_ms: 0
  };
}

// ---------------------------------------------------------------------------
// engine: unassigned lead -> phone -> handoff to the named counselor
// ---------------------------------------------------------------------------
test('an unanswerable question asks for a phone and stores the handoff', () => {
  const out = turn(L.empty(NOW), QUESTION);
  assert.equal(out.action, 'ask');
  assert.equal(out.reason, 'complex_phone');
  assert.equal(out.state.complex_handoff.question, QUESTION);
  assert.equal(out.state.complex_handoff.phone_asks, 1);
  assert.equal(out.state.pending.field, 'phone');
  assert.ok(/Nusrat Jahan/.test(out.reply.text));
  assert.equal(O.matchesForbidden(out.reply.text).length, 0);
});

test('the phone turn completes the handoff and names the counselor', () => {
  const first = turn(L.empty(NOW), QUESTION);
  const out = turn(first.state, '01712345678');
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
  assert.ok(/8801712345678/.test(out.state.fields.phone.value), out.state.fields.phone.value);
  assert.ok(/Nusrat Jahan/.test(out.reply.text));
  assert.ok(!/counselor will verify/i.test(out.reply.text));
  assert.equal(O.matchesForbidden(out.reply.text).length, 0);
});

test('two unanswered phone asks still hand the lead over, with no phone', () => {
  let out = turn(L.empty(NOW), QUESTION);
  const firstAsk = out.reply.text;
  out = turn(out.state, 'I do not want to share it');
  assert.equal(out.action, 'ask');
  assert.equal(out.state.complex_handoff.phone_asks, 2);
  assert.notEqual(out.reply.text, firstAsk, 'the second ask must differ to pass the repetition guard');
  assert.ok(/Nusrat Jahan/.test(out.reply.text));
  out = turn(out.state, 'still no number');
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
  assert.equal(out.phone, '');
  assert.equal(Object.prototype.hasOwnProperty.call(out.state, 'complex_handoff'), false);
  assert.ok(/Nusrat Jahan/.test(out.reply.text));
});

test('a known phone or a phone chat id hands over immediately', () => {
  const typed = turn(withPhone('01712345678'), QUESTION);
  assert.equal(typed.action, 'human');
  assert.equal(typed.reason, 'complex_question');
  const fallback = turn(L.empty(NOW), QUESTION, { phoneFallback: '8801712345678' });
  assert.equal(fallback.action, 'human');
  assert.equal(fallback.reason, 'complex_question');
  // The chat-id phone must be persisted so the CRM forward and the brief have it.
  assert.equal(fallback.state.fields.phone.value, '+8801712345678');
});

test('an off-topic intent hands over even when a KB topic matched', () => {
  const out = turn(L.empty(NOW), 'Tell me about the visa', { intent: 'off_topic', phoneFallback: '8801712345678' });
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
});

test('an off-topic statement without a question mark still hands over', () => {
  const out = turn(L.empty(NOW), 'This is a scam', { intent: 'off_topic', phoneFallback: '8801712345678' });
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
});

test('a generic "can you help me" is not escalated', () => {
  const out = turn(L.empty(NOW), 'Can you help me?', { phoneFallback: '8801712345678' });
  assert.notEqual(out.reason, 'complex_question');
  assert.notEqual(out.reason, 'complex_phone');
});

test('a normal KB question is answered, not handed over', () => {
  const out = turn(withPhone('01712345678'), 'How much is the visa fee?');
  assert.notEqual(out.reason, 'complex_question');
  assert.notEqual(out.reason, 'complex_phone');
});

test('an assigned lead gets a silent wrong-channel decision', () => {
  const out = turn(L.empty(NOW), QUESTION, { assigned: 'CNS-SABBIR', phoneFallback: '8801712345678' });
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'wrong_channel');
  assert.equal(out.reply.text, '');
  assert.equal(out.state.complex_handoff.assigned, true);
});

test('the age rule wins: a known over-30 lead is not handed to a counselor', () => {
  const s = withPhone('01712345678');
  s.fields.dob = { value: '1992-01-01', source: 'user_typed', confirmed: true, asked_at: 0, ask_count: 1, meta: {} };
  const out = turn(s, QUESTION);
  assert.notEqual(out.reason, 'complex_question');
  assert.notEqual(out.reason, 'complex_phone');
  assert.equal(Object.prototype.hasOwnProperty.call(out.state, 'complex_handoff'), false);
});

test('a known exactly-30 lead still qualifies for the normal handoff', () => {
  const s = withPhone('01712345678');
  s.fields.dob = { value: '1993-11-14', source: 'user_typed', confirmed: true, asked_at: 0, ask_count: 1, meta: {} };
  const out = turn(s, QUESTION);
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
});

test('an age column alone also blocks the handoff', () => {
  const out = turn(L.empty(NOW), QUESTION, { age: 35, phoneFallback: '8801712345678' });
  assert.notEqual(out.reason, 'complex_question');
  assert.notEqual(out.reason, 'complex_phone');
  const ok = turn(L.empty(NOW), QUESTION, { age: 30, phoneFallback: '8801712345678' });
  assert.equal(ok.reason, 'complex_question');
});

test('a complete profile still hands over an unanswerable question before the summary', () => {
  const full = "Hi, I'm Shoaib Ahmed. I want to do a bachelor's in computer science in Korea. I'm from Bangladesh. HSC 2021 GPA 4.83/5, SSC 2019 4.72/5. No IELTS yet. March 2027 intake. DOB 12 May 2004.";
  const first = turn(L.empty(NOW), full, { isFirst: true, phoneFallback: '8801712345678' });
  assert.equal(first.action, 'final');
  const s = L.clone(first.state);
  s.handoff = false;
  s.summary_sent = false;
  const out = turn(s, QUESTION, { phoneFallback: '8801712345678' });
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
});

test('an already-summarized assigned lead gets the silent wrong-channel path', () => {
  const s = withPhone('01712345678');
  s.handoff = true;
  s.summary_sent = true;
  const out = turn(s, QUESTION, { assigned: 'CNS-SABBIR', phoneFallback: '8801712345678' });
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'wrong_channel');
  assert.equal(out.reply.text, '');
});

test('a lead already owned by the complex counselor is not reported as wrong-channel', () => {
  const out = turn(L.empty(NOW), QUESTION, { assigned: 'CNS-NUSRAT', complexId: 'CNS-NUSRAT', phoneFallback: '8801712345678' });
  assert.equal(out.action, 'human');
  assert.equal(out.reason, 'complex_question');
  assert.notEqual(out.reason, 'wrong_channel');
});

test('a completed handoff clears the pending marker for a later resume', () => {
  const out = turn(withPhone('01712345678'), QUESTION);
  assert.equal(out.reason, 'complex_question');
  assert.equal(Object.prototype.hasOwnProperty.call(out.state, 'complex_handoff'), false);
  const first = turn(L.empty(NOW), QUESTION);
  const second = turn(first.state, '01712345678');
  assert.equal(second.reason, 'complex_question');
  assert.equal(Object.prototype.hasOwnProperty.call(second.state, 'complex_handoff'), false);
});

test('the lead age cap is shared by the eligibility and handoff paths', () => {
  assert.equal(EG.util.MAX_LEAD_AGE, 30);
});

// ---------------------------------------------------------------------------
// voice
// ---------------------------------------------------------------------------
test('the handoff wording names Nusrat in every language and passes the guards', () => {
  for (const language of ['en', 'bn', 'banglish']) {
    const ask = V.composeComplexAskPhone(L.empty(NOW), { language: language, counselorName: 'Nusrat Jahan' });
    assert.ok(/Nusrat Jahan/.test(ask.text), language + ': ' + ask.text);
    assert.equal(O.matchesForbidden(ask.text).length, 0, language + ': ' + ask.text);
    const final = V.composeComplexHandoff(L.empty(NOW), { language: language, counselorName: 'Nusrat Jahan' });
    assert.ok(/Nusrat Jahan/.test(final.text), language + ': ' + final.text);
    assert.equal(final.text.indexOf('?'), -1, language + ': ' + final.text);
    assert.equal(O.matchesForbidden(final.text).length, 0, language + ': ' + final.text);
  }
});

// ---------------------------------------------------------------------------
// assignment rotation exclusion
// ---------------------------------------------------------------------------
test('the complex-question counselor is excluded from the automatic rotation', () => {
  const counselors = [
    counselor('CNS-NUSRAT', 'nusrat@example.com'),
    counselor('CNS-ANIS', 'anis@example.com'),
    counselor('CNS-FARZANA', 'farzana@example.com')
  ];
  const out = A.selectCounselor({
    counselors: counselors,
    assignments: [],
    program: 'BACHELOR',
    excludeEmails: 'nusrat@example.com'
  });
  assert.ok(out.counselor);
  assert.equal(out.counselor.counselor_id, 'CNS-ANIS');
  assert.ok(!out.candidates.some((c) => c.counselor_id === 'CNS-NUSRAT'));
});

test('when only the excluded counselor is active, the lead queues instead of being assigned', () => {
  const out = A.selectCounselor({
    counselors: [counselor('CNS-NUSRAT', 'nusrat@example.com')],
    assignments: [],
    program: 'BACHELOR',
    excludeEmails: 'nusrat@example.com'
  });
  assert.equal(out.counselor, null);
  assert.equal(out.candidates.length, 0);
});

test('a batch never assigns the excluded counselor', () => {
  const counselors = [
    counselor('CNS-NUSRAT', 'nusrat@example.com'),
    counselor('CNS-ANIS', 'anis@example.com')
  ];
  const out = A.simulateBatch({
    students: [
      { student_id: 'a', target_program: 'BACHELOR' },
      { student_id: 'b', target_program: 'BACHELOR' },
      { student_id: 'c', target_program: 'BACHELOR' }
    ],
    counselors: counselors,
    assignments: [],
    excludeEmails: 'nusrat@example.com'
  });
  const ids = out.assigned.map((x) => x.assignment.counselor_id);
  assert.equal(ids.length, 3);
  assert.ok(ids.every((id) => id === 'CNS-ANIS'));
  assert.equal(out.queued.length, 0);
});

test('an explicit handover can still target the excluded counselor', () => {
  const assignment = A.buildAssignment({
    student: { student_id: 's1', target_program: 'MASTER' },
    counselor: { counselor_id: 'CNS-NUSRAT', name: 'Nusrat Jahan' },
    conversationId: 's1',
    reason: 'complex_question',
    assignedBy: 'handoff',
    nowMs: NOW
  });
  assert.equal(assignment.counselor_id, 'CNS-NUSRAT');
  assert.equal(assignment.reason, 'complex_question');
  assert.equal(assignment.assigned_by, 'handoff');
});

// ---------------------------------------------------------------------------
// counselor briefs
// ---------------------------------------------------------------------------
test('the complex brief carries the question, phone and assignment', () => {
  const text = N.complexBrief({
    student: { full_name: 'Nusrat Jahan', target_program: 'BACHELOR' },
    assignment: { assignment_id: 'asg_1', counselor_id: 'CNS-NUSRAT', program: 'BACHELOR' },
    counselor: { name: 'Nusrat Jahan' },
    conversation: { conversation_id: '8801@c.us' },
    question: QUESTION,
    phone: '01712345678'
  });
  assert.ok(/Nusrat Jahan/.test(text));
  assert.ok(/01712345678/.test(text));
  assert.ok(/quantum physics/.test(text));
  assert.ok(/asg_1/.test(text));
  assert.equal(N.complexMessageId({ assignment_id: 'asg_1' }), 'complex-handoff-asg_1');
});

test('the wrong-channel brief tells the owner to follow up and stay silent', () => {
  const text = N.wrongChannelBrief({
    student: { full_name: 'Nusrat Jahan' },
    counselor: { name: 'Sabbir Hossain' },
    conversation: { conversation_id: '8801@c.us' },
    question: QUESTION,
    phone: '01712345678'
  });
  assert.ok(/Wrong WhatsApp channel/i.test(text));
  assert.ok(/follow up/i.test(text));
  assert.ok(/will not reply/i.test(text));
  assert.ok(/quantum physics/.test(text));
  assert.ok(N.wrongChannelMessageId({ conversation_id: '8801@c.us', question: QUESTION }).indexOf('wrong-channel-') === 0);
  assert.equal(
    N.wrongChannelMessageId({ conversation_id: 'c1', question: 'A  B' }),
    N.wrongChannelMessageId({ conversation_id: 'c1', question: 'A B' })
  );
});

// ---------------------------------------------------------------------------
// workflow wiring
// ---------------------------------------------------------------------------
const WF = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', name), 'utf8'));
const eg02 = WF('eg-02-orchestrator.json');
const eg05 = WF('eg-05-assign.json');
const eg13 = WF('eg-13-counselor-notify.json');

function codeOf(wf, name) {
  const node = wf.nodes.find((n) => n.name === name);
  assert.ok(node, name + ' is missing');
  return node.parameters.jsCode || '';
}

test('the orchestrator routes handoff and wrong-channel before the normal assign', () => {
  for (const name of ['IF Handoff', 'IF Wrong Channel', 'Assign Handoff', 'Parse Handoff', 'IF Handoff Assigned', 'Notify Wrong Channel', 'IF Silent', 'Skip Reply']) {
    assert.ok(eg02.nodes.some((n) => n.name === name), name + ' is missing');
  }
  const out = (from, branch) => {
    const c = eg02.connections[from];
    return c && c.main && c.main[branch] ? c.main[branch].map((x) => x.node) : [];
  };
  assert.deepEqual(out('Parse Handoff', 0), ['IF Handoff Assigned']);
  assert.ok(out('IF Handoff Assigned', 0).includes('Build Reply Payload'));
  assert.ok(out('IF Handoff Assigned', 1).includes('Assign Human'));
  assert.match(codeOf(eg02, 'Build Reply Payload'), /handoffAssigned/);
  assert.match(codeOf(eg02, 'Build Lead Sync'), /handoffAgeOk/);
  assert.match(codeOf(eg02, 'Turn'), /phoneFallback/);
  assert.match(codeOf(eg02, 'Turn'), /assignedCounselorId/);
  assert.match(codeOf(eg02, 'Turn'), /reason:\s*turn\.reason\s*\|\|\s*turn\.action/);
  assert.match(codeOf(eg02, 'Build Reply Payload'), /nusrat_handoff/);
  assert.match(codeOf(eg02, 'Build Reply Payload'), /wrong_channel/);
  assert.match(codeOf(eg02, 'Build Reply Payload'), /silent\s*[:=]\s*true/);
  assert.match(codeOf(eg02, 'Build Reply Payload'), /handoffFailed/);
  assert.match(codeOf(eg02, 'Build Lead Sync'), /complex_question/);
});

test('assignment excludes Nusrat by email and supports an explicit handover', () => {
  const compute = codeOf(eg05, 'Compute');
  assert.match(compute, /excludeEmails/);
  assert.match(compute, /counselor_email/);
  assert.match(compute, /counselor_not_found/);
  const notify = eg05.nodes.find((n) => n.name === 'Notify Counselor');
  assert.ok(notify, 'Notify Counselor is missing');
  const body = String((notify.parameters && (notify.parameters.jsonBody || notify.parameters.bodyExpression)) || '');
  assert.match(body, /complex_question/);
});

test('notify accepts the two new kinds and the paused handler stays silent', () => {
  assert.match(codeOf(eg13, 'Init'), /question: String/);
  assert.match(codeOf(eg13, 'Build Notice'), /complex_question/);
  assert.match(codeOf(eg13, 'Build Notice'), /wrong_channel/);
  assert.match(codeOf(eg02, 'Paused Handle'), /nusrat_handoff/);
  assert.match(codeOf(eg02, 'Paused Handle'), /wrong_channel/);
  assert.match(codeOf(eg02, 'Paused Handle'), /conv\.state === 'closed'/);
});

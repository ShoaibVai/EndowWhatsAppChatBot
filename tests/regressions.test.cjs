// ============================================================================
//  Regression tests for the 2026-11-30 dry-run findings.
//  Each test reproduces a bug caught in the live VPS dry run and pins the fix.
// ============================================================================
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

require(path.join(__dirname, '..', 'lib', 'util.cjs'));
require(path.join(__dirname, '..', 'lib', 'profile.cjs'));
require(path.join(__dirname, '..', 'lib', 'state.cjs'));
require(path.join(__dirname, '..', 'lib', 'spam.cjs'));
require(path.join(__dirname, '..', 'lib', 'contracts.cjs'));
require(path.join(__dirname, '..', 'lib', 'templates.cjs'));
require(path.join(__dirname, '..', 'lib', 'leadstate.cjs'));
require(path.join(__dirname, '..', 'lib', 'voice.cjs'));
require(path.join(__dirname, '..', 'lib', 'outbound.cjs'));
require(path.join(__dirname, '..', 'lib', 'engine.cjs'));
const L = require(path.join(__dirname, '..', 'lib', 'leadstate.cjs'));
const P = require(path.join(__dirname, '..', 'lib', 'profile.cjs'));
const M = require(path.join(__dirname, '..', 'lib', 'matcher.cjs'));
const LF = require(path.join(__dirname, '..', 'lib', 'leadforward.cjs'));
const C = require(path.join(__dirname, '..', 'lib', 'calls.cjs'));
const E = globalThis.EG.engine;

// --- 1. Banglish/Bangla negation must beat the echoed test name -------------
test('negation: "ielts nai re vai" resolves to none, not IELTS', () => {
  const r = L.normalizeEnglish({ test: 'IELTS', score: null }, 'na vai ielts nai re vai');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.value.test, 'none');
  assert.strictEqual(r.value.score, null);
});

test('negation: Bangla "ইংরেজি টেস্ট দিইনি" resolves to none', () => {
  const r = L.normalizeEnglish({ test: 'IELTS', score: null }, 'ইংরেজি টেস্ট দিইনি, এখনো দেই নাই');
  assert.strictEqual(r.value.test, 'none');
});

test('negation: a real score beats negation words ("ielts 6.5, no problem")', () => {
  const r = L.normalizeEnglish({ test: 'IELTS', score: null }, 'ielts 6.5, no problem');
  assert.strictEqual(r.value.test, 'IELTS');
  assert.strictEqual(r.value.score, 6.5);
});

test('negation: "will take it later" is plan, not none', () => {
  const r = L.normalizeEnglish({ test: 'IELTS', score: null }, 'ielts dibo, will take it later');
  assert.strictEqual(r.value.test, 'plan');
});

test('profile.normalizeEnglishTest mirrors the negation rule', () => {
  assert.strictEqual(P.normalizeEnglishTest('ielts nai'), 'none');
  assert.strictEqual(P.normalizeEnglishTest('IELTS'), 'IELTS');
});

// --- 5. WhatsApp LID chats must collect a real phone ------------------------
function completeStateWithoutPhone() {
  const now = Date.now();
  let state = L.empty(now);
  const apply = (cands) => {
    state = L.apply(state, cands, { text: '' }).state;
  };
  apply([{ field: 'last_education', value: 'BACHELORS', confidence: 0.95 }]);
  apply([{ field: 'programme_level', value: 'MASTERS', confidence: 0.95 }]);
  apply([{ field: 'programme_field', value: 'Computer Science', confidence: 0.9 }]);
  apply([{ field: 'country', value: 'Bangladesh', confidence: 0.9 }]);
  apply([{ field: 'bachelor', value: { year: 2024, gpa: 3.2, scale: 4 }, confidence: 0.9 }]);
  apply([{ field: 'hsc', value: { year: 2019, gpa: 5, scale: 5 }, confidence: 0.9 }]);
  apply([{ field: 'dob', value: '2002-06-14', confidence: 0.9 }]);
  apply([{ field: 'language', value: { test: 'IELTS', score: 6.5, cefr: '' }, confidence: 0.9 }]);
  apply([{ field: 'intake', value: '2027-03', confidence: 0.9 }]);
  apply([{ field: 'name', value: 'Farhan Chowdhury', confidence: 0.9 }]);
  return state;
}

test('phone: normalizePhoneValue accepts BD and international forms', () => {
  assert.strictEqual(P.normalizePhoneValue('01712345678'), '+8801712345678');
  assert.strictEqual(P.normalizePhoneValue('+880 1712-345678'), '+8801712345678');
  assert.strictEqual(P.normalizePhoneValue('+82 10 1234 5678'), '+821012345678');
  assert.strictEqual(P.normalizePhoneValue('abc'), '');
});

test('LID chat: phone is required and asked before the summary', () => {
  const state = completeStateWithoutPhone();
  const out = E.runTurn({ state, text: 'ok', needsPhone: true, isFirst: false, chatId: '212296123023556@lid' });
  assert.notStrictEqual(out.action, 'final');
  const asked = (out.reply.fields || []).includes('phone') || /phone|number|নম্বর/i.test(out.reply.text || '');
  assert.ok(asked, 'expected a phone question, got: ' + out.reply.text);
});

test('regular @c.us chat: phone is required and asked before the summary', () => {
  const state = completeStateWithoutPhone();
  const out = E.runTurn({ state, text: 'ok', needsPhone: true, isFirst: false, chatId: '880170009101@c.us' });
  assert.notStrictEqual(out.action, 'final');
  const asked = (out.reply.fields || []).includes('phone') || /whatsapp|phone|number/i.test(out.reply.text || '');
  assert.ok(asked, 'expected a WhatsApp number question, got: ' + out.reply.text);
});

test('regular @c.us chat: providing the WhatsApp number reaches the summary', () => {
  let state = completeStateWithoutPhone();
  state = L.apply(state, [{ field: 'phone', value: '+8801712345678', confidence: 0.95 }], { text: '' }).state;
  const out = E.runTurn({ state, text: 'ok', needsPhone: true, isFirst: false, chatId: '880170009101@c.us' });
  assert.strictEqual(out.action, 'final');
});

test('callers may disable the phone requirement explicitly', () => {
  const state = completeStateWithoutPhone();
  const out = E.runTurn({ state, text: 'ok', needsPhone: false, isFirst: false, chatId: '880170009101@c.us' });
  assert.strictEqual(out.action, 'final');
});

test('typed phone answers a pending phone question in E.164', () => {
  const state = completeStateWithoutPhone();
  const cands = L.parsePending('01712 345678', state, { field: 'phone', fields: ['phone'] });
  assert.strictEqual(cands.length, 1);
  assert.strictEqual(cands[0].value, '+8801712345678');
});

test('toStudent: typed phone reaches the student row', () => {
  let state = completeStateWithoutPhone();
  state = L.apply(state, [{ field: 'phone', value: '+8801712345678', confidence: 0.95 }], { text: '' }).state;
  const s = L.toStudent({ student_id: 'x' }, state);
  assert.strictEqual(s.phone, '+8801712345678');
});

test('leadforward: a LID is never sent as the CRM phone', () => {
  const base = { student: { student_id: '212296123023556@lid', wa_chat_id: '212296123023556@lid', full_name: 'Farhan' }, conversation: { conversation_id: '212296123023556@lid' } };
  const withoutPhone = LF.buildLeadPayload(base);
  assert.strictEqual(withoutPhone.phone, '');
  assert.strictEqual(LF.shouldForward({ action: 'final', student: base.student }).ok, false);
  const withPhone = LF.buildLeadPayload(Object.assign({}, base, { student: Object.assign({}, base.student, { phone: '+8801712345678' }) }));
  assert.strictEqual(withPhone.phone, '+8801712345678');
  assert.strictEqual(withPhone.phone_normalized, '8801712345678');
  assert.strictEqual(LF.shouldForward({ action: 'final', student: Object.assign({}, base.student, { phone: '+8801712345678' }) }).ok, true);
});

test('leadforward: @c.us chats keep using the chat number', () => {
  const payload = LF.buildLeadPayload({ student: { student_id: '880170009101@c.us', wa_chat_id: '880170009101@c.us', full_name: 'Rahim' }, conversation: { conversation_id: '880170009101@c.us' } });
  assert.strictEqual(payload.phone, '+880170009101');
});

// --- 6. Partial intake answers: infer the year, don't loop ------------------
const NOW = Date.parse('2026-12-02T00:00:00Z'); // December 2026 (Asia/Dhaka)

test('intake: "march intake" infers the next March', () => {
  const d = L.detectIntakeDetailed('march intake', NOW);
  assert.strictEqual(d.value, '2027-03');
  assert.strictEqual(d.inferred, true);
});

test('intake: Bangla "মার্চ" infers the next March', () => {
  assert.strictEqual(L.detectIntakeDetailed('মার্চ', NOW).value, '2027-03');
});

test('intake: current month is kept, past months roll to next year', () => {
  assert.strictEqual(L.detectIntakeDetailed('december', NOW).value, '2026-12');
  assert.strictEqual(L.detectIntakeDetailed('november', NOW).value, '2027-11');
});

test('intake: an explicit year is never overridden', () => {
  const d = L.detectIntakeDetailed('march 2028', NOW);
  assert.strictEqual(d.value, '2028-03');
  assert.strictEqual(d.inferred, false);
  assert.strictEqual(L.detectIntakeDetailed('march 2024', NOW).value, '2024-03');
});

test('intake: no inference from a date of birth or a bare "may"', () => {
  assert.strictEqual(L.detectIntakeDetailed('born 2 march 2004', NOW).value, '');
  assert.strictEqual(L.detectIntakeDetailed('I may be interested in studying later maybe', NOW).value, '');
});

test('intake: a dense profile with DOB and other years still infers "march intake"', () => {
  const d = L.detectIntakeDetailed('Bachelor 2023 CGPA 3.3/4, HSC 2018 4.8/5, IELTS 6.0, masters in business, march intake, born 2 Jan 2001, from Bangladesh', NOW);
  assert.strictEqual(d.value, '2027-03');
  assert.strictEqual(d.inferred, true);
});

test('intake: spring without a year infers March; a bare year is not enough', () => {
  assert.strictEqual(L.detectIntakeDetailed('spring intake', NOW).value, '2027-03');
  assert.strictEqual(L.detectIntakeDetailed('2027', NOW).value, '');
});

test('intake: month-only answer completes the profile instead of re-asking', () => {
  const now = NOW;
  let state = L.empty(now);
  const apply = (cands) => { state = L.apply(state, cands, { text: '' }).state; };
  apply([{ field: 'last_education', value: 'BACHELORS', confidence: 0.95 }]);
  apply([{ field: 'programme_level', value: 'MASTERS', confidence: 0.95 }]);
  apply([{ field: 'programme_field', value: 'Computer Science', confidence: 0.9 }]);
  apply([{ field: 'country', value: 'Bangladesh', confidence: 0.9 }]);
  apply([{ field: 'bachelor', value: { year: 2024, gpa: 3.2, scale: 4 }, confidence: 0.9 }]);
  apply([{ field: 'hsc', value: { year: 2019, gpa: 5, scale: 5 }, confidence: 0.9 }]);
  apply([{ field: 'dob', value: '2002-06-14', confidence: 0.9 }]);
  apply([{ field: 'language', value: { test: 'IELTS', score: 6.5, cefr: '' }, confidence: 0.9 }]);
  apply([{ field: 'name', value: 'Farhan Chowdhury', confidence: 0.9 }]);
  const out = E.runTurn({ state, text: 'march intake', needsPhone: false, isFirst: false, now, chatId: '880170009401@c.us' });
  assert.strictEqual(L.rawValue(out.state, 'intake'), '2027-03');
  assert.strictEqual(out.action, 'final');
});

test('intake: a month with a past year is rejected (fallback asks the year)', () => {
  const state = L.empty(NOW);
  const res = L.apply(state, [{ field: 'intake', value: 'march 2024' }], { text: '' });
  assert.strictEqual(res.rejected.some((r) => r.field === 'intake' && r.reason === 'past_intake'), true);
});

// --- 8. Calls are never answered -------------------------------------------
test('calls: only call events are routed to the call branch', () => {
  assert.strictEqual(C.isCallEvent('call.received'), true);
  assert.strictEqual(C.isCallEvent('message'), false);
});

test('calls: payload is parsed into callId/from', () => {
  const c = C.parseCall({ id: 'CALLID123', from: '880170009401@c.us', isVideo: false, timestamp: 1796190000 }, 0);
  assert.strictEqual(c.callId, 'CALLID123');
  assert.strictEqual(c.from, '880170009401@c.us');
  assert.strictEqual(c.isVideo, false);
});

test('calls: reply refuses calls and points to the assigned counselor', () => {
  const text = C.replyText({ counselorName: 'Nayeem Islam', counselorNumber: '01700000204' });
  assert.match(text, /Calls to this number are not answered/);
  assert.match(text, /এখানে মেসেজ করুন/);
  assert.match(text, /Nayeem Islam — 01700000204/);
});

test('calls: reply without an assigned counselor asks the caller to write', () => {
  const text = C.replyText({});
  assert.match(text, /Write here and the assigned counselor will contact you/);
  assert.doesNotMatch(text, /0190/);
});

test('calls: counselor numbers display as dialable local numbers', () => {
  assert.strictEqual(C.dialable('+8801700000204'), '01700000204');
  assert.strictEqual(C.dialable('01700000204'), '01700000204');
});

// --- 9. Packed intake: all remaining questions in one message + example ----
const G = require(path.join(__dirname, '..', 'lib', 'greeting.cjs'));

test('packed: everything is asked once, nothing known is re-asked', () => {
  const now = NOW;
  let state = L.empty(now);
  state = L.apply(state, [{ field: 'name', value: 'Rafi Ahmed', confidence: 0.9 }], { text: '' }).state;
  const out = E.runTurn({ state, text: 'hi', packedQuestions: true, isFirst: false, chatId: '880170009401@c.us', now });
  const q = out.reply;
  assert.strictEqual(q.prompt_key, 'everything');
  assert.strictEqual(q.packed, true);
  assert.ok(!q.fields.includes('name'), 'name already known');
  assert.ok(q.fields.includes('last_education'));
  assert.ok(q.fields.includes('dob'));
  assert.ok(q.fields.includes('language'));
  assert.ok(!q.fields.includes('intake'));
  assert.ok(!q.fields.includes('country'));
  assert.ok(q.text.includes('•'), 'bulleted list');
  assert.ok(/example/i.test(q.text), 'includes an example answer');
  assert.ok(!/\{\{/.test(q.text), 'no unresolved slots');
});

test('packed: first message packs everything with a style-matched greeting', () => {
  // The warm-up owns the very first inbound turn; this checks the packed
  // first intake that runs once the warm-up has already been sent.
  const state = Object.assign(L.empty(NOW), { warmup_sent: true });
  const out = E.runTurn({ state, text: 'Assalamu alaikum! I want to study masters in Korea.', packedQuestions: true, isFirst: true, chatId: '880170009401@c.us', now: NOW });
  assert.strictEqual(out.reply.prompt_key, 'everything');
  assert.ok(/wa['’\s-]?alaikum/i.test(out.reply.text), out.reply.text);
  assert.ok(out.reply.text.includes('We still need') || out.reply.text.includes('Just these left') || out.reply.text.includes('Shudhu egulo baki') || out.reply.text.includes('যা লাগবে') || out.reply.text.includes('Ja lagbe'));
});

test('packed: the example lists only the fields being asked, in order', () => {
  const V = globalThis.EG.voice;
  const state = L.empty(NOW);
  const q = {
    prompt_key: 'everything',
    fields: ['hsc', 'dob', 'language', 'name']
  };
  const text = V.packedQuestion(state, q, 'en');
  assert.match(text, /Example answer:/);
  const order = ['HSC 2022', 'born 12 May 2004', 'IELTS 6.5', 'Md. Karim'];
  const idx = order.map((s) => text.indexOf(s));
  idx.forEach((i, n) => assert.ok(i > -1, order[n] + ' missing from example'));
  assert.deepStrictEqual(idx.slice().sort((a, b) => a - b), idx, 'example order matches the bullet list');
});

test('packed: each bullet and each example field is on its own line', () => {
  const V = globalThis.EG.voice;
  const state = L.empty(NOW);
  const q = { prompt_key: 'everything', fields: ['dob', 'language', 'name'] };
  const text = V.packedQuestion(state, q, 'en');
  const lines = text.split('\n');
  assert.ok(lines.includes('• your date of birth'), text);
  assert.ok(lines.includes('• your English test and score, or say “no test yet”'), text);
  assert.ok(lines.includes('• your full name as on your passport'), text);
  assert.ok(lines.includes('Example answer:'), text);
  assert.ok(lines.some((l) => l.includes('born 12 May 2004;')), text);
  assert.ok(lines.some((l) => l.includes('IELTS 6.5;')), text);
  assert.ok(lines.some((l) => l.includes('Md. Karim”')), text);
});

test('packed: a re-pack does not repeat the first-message preamble', () => {
  const V = globalThis.EG.voice;
  let state = L.empty(NOW);
  state = L.apply(state, [{ field: 'name', value: 'Rafi Ahmed', confidence: 0.9 }], { text: '' }).state;
  const q = { prompt_key: 'everything', fields: ['intake', 'dob'], allowed_levels: ['BACHELORS'] };
  const text = V.packedQuestion(state, q, 'en');
  assert.ok(!text.includes('partial answers are fine'), text);
  assert.match(text, /just these left/i);
});

test('packed: Banglish example label and samples are clean', () => {
  const V = globalThis.EG.voice;
  const state = L.empty(NOW);
  const q = { prompt_key: 'everything', fields: ['dob', 'language'] };
  const text = V.packedQuestion(state, q, 'banglish');
  assert.ok(!/udhar/i.test(text), 'no Hindi "Udhar"');
  assert.ok(!/\bnam\b/i.test(text), 'no stray "nam" prefix');
  assert.match(text, /Udahoron:/);
  assert.match(text, /jonmo 12 May 2004;\nIELTS 6.5/);
});

test('language: Latin-script religious greetings are treated as Banglish', () => {
  assert.strictEqual(P.inferLanguage('Assalamu alaikum'), 'banglish');
  assert.strictEqual(P.inferLanguage('Assalamu alaikum! I want to study in Korea.'), 'banglish');
  assert.strictEqual(P.inferLanguage('Namaste'), 'banglish');
  assert.strictEqual(P.inferLanguage('hello there, I want to study in Korea'), 'en');
});

test('packed: a Latin-script salam opening gets the Banglish packed message', () => {
  const state = Object.assign(L.empty(NOW), { warmup_sent: true });
  const out = E.runTurn({ state, text: 'Assalamu alaikum', packedQuestions: true, isFirst: true, chatId: '880170009401@c.us', now: NOW });
  assert.strictEqual(out.language, 'banglish');
  assert.match(out.reply.text, /wa-?alaikum/i);
  assert.ok(out.reply.text.includes('Ja lagbe:'), out.reply.text);
  assert.ok(out.reply.text.includes('Udahoron:'), out.reply.text);
});

test('language: everyday Banglish is not mistaken for English', () => {
  assert.strictEqual(P.inferLanguage('korea te porar iccha'), 'banglish');
  assert.strictEqual(P.inferLanguage('amar nam Rafi'), 'banglish');
  assert.strictEqual(P.inferLanguage('korea te jete chai'), 'banglish');
  assert.strictEqual(P.inferLanguage('IELTS nai'), 'banglish');
  assert.strictEqual(P.inferLanguage('GPA 4.5'), 'en');
  assert.strictEqual(P.inferLanguage('I want to study in Korea'), 'en');
});

test('packed: a Banglish first message is fully in Banglish', () => {
  const state = Object.assign(L.empty(NOW), { warmup_sent: true });
  const out = E.runTurn({ state, text: 'korea te porar iccha', packedQuestions: true, isFirst: true, chatId: '880170009981@c.us', now: NOW });
  assert.strictEqual(out.language, 'banglish');
  const text = out.reply.text;
  assert.ok(text.includes('Ja lagbe:'), text);
  assert.ok(text.includes('• apnar last completed education, result ar passing year'), text);
  assert.ok(text.includes('• apnar jonmo tarikh'), text);
  assert.ok(text.includes('• apnar English test ar score, ba “no test yet”'), text);
  assert.ok(text.includes('• passport onujayi apnar full name'), text);
  assert.ok(text.includes('Udahoron:'), text);
  assert.ok(!text.includes('We still need'), text);
  assert.ok(!text.includes('Example answer'), text);
  assert.ok(!/date of birth/.test(text), text);
});

test('packed: a Banglish re-pack keeps the localized example', () => {
  const first = E.runTurn({ text: 'korea te porar iccha', packedQuestions: true, isFirst: true, chatId: '880170009981@c.us', now: NOW });
  const out = E.runTurn({ state: first.state, text: 'amar nam Rafi, hsc 2022 4.5/5, march 2027 intake', packedQuestions: true, isFirst: false, chatId: '880170009981@c.us', now: NOW + 60000 });
  const text = out.reply.text;
  assert.strictEqual(out.language, 'banglish');
  assert.ok(text.includes('Shudhu egulo baki'), text);
  assert.ok(text.includes('• apnar jonmo tarikh'), text);
  assert.ok(text.includes('Udahoron:'), text);
  assert.ok(/jonmo 12 May 2004/.test(text), text);
  assert.ok(!/born 12 May/.test(text), text);
  assert.ok(!/Just these left/.test(text), text);
});

test('packed: a first-message statement of intent goes straight to the intake', () => {
  // Turn 1 sends the warm-up; with warm-up already sent, the stated intent
  // goes straight to the packed intake on the first intake turn.
  const state = Object.assign(L.empty(NOW), { warmup_sent: true });
  const out = E.runTurn({ state, text: 'korea te porar iccha', packedQuestions: true, isFirst: true, chatId: '880170009985@c.us', now: NOW });
  assert.strictEqual(out.language, 'banglish');
  assert.strictEqual(out.reply.prompt_key, 'everything');
  // No "ask a counselor" answer glued in front of the intake.
  assert.ok(!/counselor/i.test(out.reply.text.split('\n')[0]), out.reply.text);
  assert.ok(out.reply.text.indexOf('Ja lagbe:') > -1, out.reply.text);
});

test('packed: a statement is not answered as a question even when the extractor says so', () => {
  const state = Object.assign(L.empty(NOW), { warmup_sent: true });
  const out = E.runTurn({
    state,
    text: 'korea te porar iccha',
    packedQuestions: true,
    isFirst: true,
    extraction: { language: 'banglish', intent: 'ask_question' },
    chatId: '880170009987@c.us',
    now: NOW
  });
  assert.strictEqual(out.language, 'banglish');
  assert.ok(!/counselor/i.test(out.reply.text.split('\n')[0]), out.reply.text);
  assert.ok(out.reply.text.includes('Ja lagbe:'), out.reply.text);
});

test('packed: an answered question keeps the intake block on its own lines', () => {
  const warm = E.runTurn({ text: 'hi', packedQuestions: true, isFirst: true, chatId: '880170009986@c.us', now: NOW });
  const out = E.runTurn({ state: warm.state, text: 'how much are the fees?', packedQuestions: true, isFirst: false, chatId: '880170009986@c.us', now: NOW + 60000 });
  const lines = out.reply.text.split('\n');
  assert.ok(/tuition|fee|counselor/i.test(lines[0]), out.reply.text);
  assert.ok(lines.includes('We still need:') || lines.includes('Answer what you can in one message — partial answers are fine, the rest can follow.'), out.reply.text);
  assert.ok(lines.filter((l) => l.startsWith('• ')).length >= 4, out.reply.text);
  assert.ok(lines.includes('Example answer:'), out.reply.text);
});

test('greeting: religious openings are detected and answered in kind', () => {
  assert.strictEqual(G.detectStyle('Assalamu alaikum!', 'en').religious, 'salam');
  assert.strictEqual(G.detectStyle('আসসালামু আলাইকুম', 'bn').religious, 'salam');
  assert.strictEqual(G.detectStyle('namaste', 'en').religious, 'namaste');
  assert.strictEqual(G.detectStyle('নমস্কার', 'bn').religious, 'namaste');
  assert.ok(/wa['’]?alaikum|wa-alaikum/i.test(G.pick(G.detectStyle('assalamu alaikum'), 'en', 'x')));
  assert.ok(/namaskar|namaste/i.test(G.pick(G.detectStyle('namaskar'), 'en', 'x')));
});

test('greeting: formal vs casual register', () => {
  assert.strictEqual(G.detectStyle('Dear sir, kindly assist me with my application.', 'en').register, 'formal');
  assert.strictEqual(G.detectStyle('ki re bhai, ki khobor', 'banglish').register, 'casual');
});

test('outbound: a packed message is not rejected for length or question count', () => {
  const long = 'We still need:' + '\n' + ('• something\n'.repeat(30)) + '\nExample answer: anything you have.';
  const V = require(path.join(__dirname, '..', 'lib', 'outbound.cjs'));
  const r = V.validate({ text: long, state: { fields: {} }, isFirst: true, language: 'en', maxQuestions: 1, maxChars: 420, isPacked: true });
  assert.ok(!r.violations.some((v) => v.code === 'too_long' || v.code === 'too_long_chars' || v.code === 'too_many_questions'), JSON.stringify(r.violations));
});

// --- 7. DOB/intake numbers must not become education results ---------------
test('education: "born 2 Jan 2001" does not create a Master’s record', () => {
  const parsed = L.parseText('masters in business, march intake, born 2 Jan 2001, from Bangladesh');
  const masters = parsed.candidates.find((c) => c.field === 'masters');
  assert.strictEqual(masters, undefined);
});

test('education: intake year does not become a Master’s passing year', () => {
  const parsed = L.parseText('masters in business, march 2027, from Bangladesh');
  const masters = parsed.candidates.find((c) => c.field === 'masters');
  assert.strictEqual(masters, undefined);
});

test('education: an impossible pre-birth passing year is rejected from model output', () => {
  const cands = L.fromExtraction({ fields: {
    date_of_birth: { value: '2001-01-02' },
    masters_year: { value: 2001 },
    bachelor_year: { value: 2022 }
  } }, 'born 2001');
  assert.strictEqual(cands.some((c) => c.field === 'masters'), false);
  assert.strictEqual(cands.some((c) => c.field === 'bachelor'), true);
});

// --- 4. A dense message must not glue the next fact onto the name -----------
test('normalizeName: sentence boundary before a field word is cut', () => {
  assert.strictEqual(P.normalizeName('Rashid Khan. Bachelor 2024 CGPA 3.2/4'), 'Rashid Khan');
  assert.strictEqual(P.normalizeName('Karim Ahmed, IELTS 6.5'), 'Karim Ahmed');
});

test('normalizeName: initials keep their period', () => {
  assert.strictEqual(P.normalizeName('Md. Rahim Ahmed'), 'Md. Rahim Ahmed');
});

// --- 2. A future intake year must never become a passing year ---------------
test('toStudent: intake year mistyped as bachelor_year is pruned for HSC holders', () => {
  const now = Date.now();
  let state = L.empty(now);
  state = L.apply(state, [
    { field: 'last_education', value: 'HSC', source: 'user_typed', confidence: 0.95 },
    { field: 'programme_level', value: 'BACHELORS', source: 'user_typed', confidence: 0.9 },
    { field: 'hsc', value: { year: 2023, gpa: 4.5, scale: 5 }, source: 'user_typed', confidence: 0.9 }
  ], { text: 'HSC 2023, 4.50, bachelor korte chai' }).state;
  // Simulate the bad extraction: "march 2027 intake" leaked into bachelor_year.
  state.fields.bachelor = { value: { year: 2027, gpa: null, scale: null }, source: 'inferred', confirmed: false, asked_at: 0, ask_count: 0, meta: {} };
  const s = L.toStudent({ student_id: 'x' }, state);
  assert.strictEqual(s.bachelor_year, null);
  assert.strictEqual(s.bachelor_gpa, null);
  assert.strictEqual(s.hsc_year, 2023);
  assert.strictEqual(s.hsc_gpa, 4.5);
});

test('toStudent: bachelor records survive for graduate applicants', () => {
  const now = Date.now();
  let state = L.empty(now);
  state = L.apply(state, [
    { field: 'last_education', value: 'BACHELORS', source: 'user_typed', confidence: 0.95 },
    { field: 'programme_level', value: 'MASTERS', source: 'user_typed', confidence: 0.9 },
    { field: 'bachelor', value: { year: 2024, gpa: 3.2, scale: 4 }, source: 'user_typed', confidence: 0.9 }
  ], { text: 'bachelor 2024 cgpa 3.2/4' }).state;
  state.fields.masters = { value: { year: 2026, gpa: 3.9, scale: 4 }, source: 'inferred', confirmed: false, asked_at: 0, ask_count: 0, meta: {} };
  const s = L.toStudent({ student_id: 'x' }, state);
  assert.strictEqual(s.bachelor_year, 2024);
  assert.strictEqual(s.masters_year, null);
});

// --- 3. One currency in the shortlist when an fx rate is configured ---------
test('describe: KRW rows are converted to BDT when bdtPerKrw is supplied', () => {
  const picks = [
    { university_name: 'Alpha', tuition: { bdt_min: null, bdt_max: null, krw_min: 4000000, krw_max: 5000000 } },
    { university_name: 'Beta', tuition: { bdt_min: 285545, bdt_max: 297963, krw_min: null, krw_max: null } }
  ];
  const text = M.describe(picks, 'en', { fx: { bdtPerKrw: 8.3 } });
  assert.match(text, /Alpha \(BDT 33,200,000–41,500,000\)/);
  assert.match(text, /Beta \(BDT 285,545–297,963\)/);
  assert.doesNotMatch(text, /KRW/);
});

test('describe: without fx the sheet currency is kept (old behaviour)', () => {
  const picks = [
    { university_name: 'Alpha', tuition: { bdt_min: null, bdt_max: null, krw_min: 4000000, krw_max: 5000000 } },
    { university_name: 'Beta', tuition: { bdt_min: 285545, bdt_max: 297963, krw_min: null, krw_max: null } }
  ];
  const text = M.describe(picks, 'en');
  assert.match(text, /Alpha \(KRW 4,000,000–5,000,000\)/);
  assert.match(text, /Beta \(BDT 285,545–297,963\)/);
});

// --- audit remediation: opt-out, consent, recovery contracts ----------------
test('opt-out: explicit stop/unsubscribe/Bangla phrases are recognised', () => {
  for (const t of ['stop', 'STOP.', 'unsubscribe', 'remove me', 'do not message me', 'please do not text me', 'আর মেসেজ দেবেন না', 'মেসেজ পাঠাবেন না', 'bondho koro']) {
    assert.strictEqual(E.isOptOut(t), true, t);
  }
});

test('opt-out: an ordinary sentence containing "stop" is not an opt-out', () => {
  for (const t of ['stop asking so many questions', 'I will stop by tomorrow', 'where is the bus stop', 'stop the car near the campus']) {
    assert.strictEqual(E.isOptOut(t), false, t);
  }
});

test('opt-out turn returns one confirmation and marks the state', () => {
  const out = E.runTurn({ text: 'STOP', isFirst: false, chatId: '880170009991@c.us', now: NOW });
  assert.strictEqual(out.action, 'optout');
  assert.ok(out.state.opted_out_at_ms);
  assert.strictEqual(out.state.pending, null);
  assert.doesNotMatch(out.reply.text, /\?/);
});

test('turn-1 warm-up does not append SMS STOP marketing footer clutter', () => {
  const first = E.runTurn({ text: 'hello', isFirst: true, packedQuestions: true, chatId: '880170009992@c.us', now: NOW });
  assert.doesNotMatch(first.reply.text, /Reply STOP/i);
  const later = E.runTurn({ state: first.state, text: 'bachelor', isFirst: false, packedQuestions: true, chatId: '880170009992@c.us', now: NOW + 60000 });
  assert.doesNotMatch(later.reply.text, /Reply STOP/i);
});

test('packed: a repeat reprompt starts with a different opener', () => {
  const V = globalThis.EG.voice;
  const U = globalThis.EG.util;
  let state = L.empty(NOW);
  state = L.apply(state, [{ field: 'name', value: 'Rafi Ahmed', confidence: 0.9 }], { text: '' }).state;
  const q = { prompt_key: 'everything', fields: ['intake', 'dob'], allowed_levels: ['BACHELORS'] };
  const first = V.packedQuestion(state, q, 'en');
  assert.match(first, /just these left/i);
  // The engine records the reply opener from the delivered text.
  const next = Object.assign({}, state, { last_openers: [U.normalizeText(first)] });
  const second = V.packedQuestion(next, q, 'en');
  assert.ok(!/^just these/i.test(second), second);
  assert.match(second, /almost done/i);
  const v = EG.outbound.validate({
    text: second, state: next, history: [first], isFirst: false,
    language: 'en', maxQuestions: 1, maxChars: 420, isPacked: true
  });
  assert.ok(!v.violations.some((x) => x.code === 'same_opener'), JSON.stringify(v.violations));
});

test('packed: a Bengali repeat reprompt also rotates its opener', () => {
  const V = globalThis.EG.voice;
  const U = globalThis.EG.util;
  let state = L.empty(NOW);
  state = L.apply(state, [{ field: 'name', value: 'রাফি আহমেদ', confidence: 0.9 }], { text: '' }).state;
  const q = { prompt_key: 'everything', fields: ['intake', 'dob'], allowed_levels: ['BACHELORS'] };
  const first = V.packedQuestion(state, q, 'bn');
  const next = Object.assign({}, state, { last_openers: [U.normalizeText(first)] });
  const second = V.packedQuestion(next, q, 'bn');
  assert.notStrictEqual(U.normalizeText(second).split(' ')[0], U.normalizeText(first).split(' ')[0], first + '\n---\n' + second);
  assert.match(second, /প্রায় শেষ/);
});

test('answer: the intake answer defers to a counselor instead of fixed dates', () => {
  const V = globalThis.EG.voice;
  assert.ok(!/next big intake|September 2027/i.test(V.ANSWER.intake), V.ANSWER.intake);
  assert.match(V.ANSWER.intake, /counselor/i);
  assert.ok(!/মার্চ ২০২৭|সেপ্টেম্বর ২০২৭/.test(V.ANSWER_BN.intake), V.ANSWER_BN.intake);
  assert.match(V.ANSWER_BN.intake, /কাউন্সেলর/);
  assert.ok(!/March 2027|September 2027/i.test(V.ANSWER_BANGLISH.intake), V.ANSWER_BANGLISH.intake);
  assert.match(V.ANSWER_BANGLISH.intake, /counselor/i);
});

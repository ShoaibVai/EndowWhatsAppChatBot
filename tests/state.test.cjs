const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
const S = require('../lib/state.cjs');

const NOW = 1_800_000_000_000;

function readyStudent() {
  return {
    student_id: 's1',
    target_program: 'BACHELOR',
    full_name: 'Rahim',
    nationality: 'Bangladesh',
    highest_education: 'HSC',
    graduation_year: 2025,
    gpa: 4.5,
    gpa_scale: 5,
    english_test: 'IELTS',
    english_score: 6.5,
    target_intake: '2027-03',
    date_of_birth: '2007-01-01',
    profile_json: '{}'
  };
}

test('a new conversation asks for the programme first', () => {
  const out = S.decide({ student: { student_id: 's1', profile_json: '{}' }, conversation: S.defaultConversation('s1', NOW), decisions: { intent: 'provide_info' }, extraction: {}, nowMs: NOW });
  assert.equal(out.action, 'ask');
  assert.deepEqual(out.fields, ['target_program']);
});

test('a ready profile is confirmed before evaluation', () => {
  const out = S.decide({ student: readyStudent(), conversation: S.defaultConversation('s1', NOW), decisions: { intent: 'provide_info' }, extraction: {}, nowMs: NOW });
  assert.equal(out.action, 'confirm');
});

test('a confirmation moves to evaluation', () => {
  const conv = S.defaultConversation('s1', NOW);
  conv.state = 'confirming';
  const out = S.decide({ student: readyStudent(), conversation: conv, decisions: { intent: 'confirm' }, extraction: {}, nowMs: NOW });
  assert.equal(out.action, 'evaluate');
});

test('a paused conversation is silent', () => {
  const conv = S.pause(S.defaultConversation('s1', NOW), 'human', NOW, 24);
  const out = S.decide({ student: readyStudent(), conversation: conv, decisions: {}, extraction: {}, nowMs: NOW });
  assert.equal(out.action, 'silent');
});

test('an explicit human request pauses the AI', () => {
  const out = S.decide({ student: readyStudent(), conversation: S.defaultConversation('s1', NOW), decisions: { intent: 'wants_human', wantsHuman: true }, extraction: {}, nowMs: NOW });
  assert.equal(out.action, 'human');
  const conv = S.applyDecision(S.defaultConversation('s1', NOW), out, NOW);
  assert.equal(conv.ai_paused, true);
  assert.equal(conv.state, 'human');
});

test('an assigned student gets an answer, not another profile form', () => {
  const conv = S.defaultConversation('s1', NOW);
  conv.state = 'assigned';
  const out = S.decide({ student: readyStudent(), conversation: conv, decisions: { intent: 'ask_question' }, extraction: {}, nowMs: NOW });
  assert.equal(out.action, 'answer');
});

test('missing fields are asked two at a time', () => {
  const student = { student_id: 's1', target_program: 'BACHELOR', full_name: 'Rahim', profile_json: '{}' };
  const out = S.decide({ student, conversation: S.defaultConversation('s1', NOW), decisions: { intent: 'provide_info' }, extraction: {}, nowMs: NOW, config: { maxQuestions: 2 } });
  assert.equal(out.action, 'ask');
  assert.equal(out.fields.length, 2);
});

test('asking records counts and timestamps', () => {
  const conv = S.recordAsked(S.defaultConversation('s1', NOW), ['gpa', 'gpa_scale'], NOW);
  assert.equal(conv.asked_fields.gpa.count, 1);
  assert.deepEqual(conv.pending_fields, ['gpa', 'gpa_scale']);
  const again = S.recordAsked(conv, ['gpa'], NOW + 1000);
  assert.equal(again.asked_fields.gpa.count, 2);
});

test('follow-up and idle close are policy-driven', () => {
  const conv = S.defaultConversation('s1', NOW);
  conv.state = 'collecting';
  conv.last_activity_ms = NOW - 25 * 60 * 60 * 1000;
  assert.equal(S.shouldFollowUp(conv, NOW, { followupHours: 24, followupMax: 3 }), true);
  assert.equal(S.shouldFollowUp(conv, NOW, { followupHours: 30, followupMax: 3 }), false);
  conv.last_activity_ms = NOW - 80 * 60 * 60 * 1000;
  assert.equal(S.shouldClose(conv, NOW, { idleCloseHours: 72 }), true);
});

test('conversation serialization round-trips arrays and objects', () => {
  let conv = S.defaultConversation('s1', NOW);
  conv = S.recordAsked(conv, ['gpa'], NOW);
  conv.flags_json = { profile_confirmed: true };
  const row = S.serializeConversation(conv);
  assert.equal(typeof row.asked_fields, 'string');
  const back = S.deserializeConversation(row);
  assert.equal(back.asked_fields.gpa.count, 1);
  assert.equal(back.flags_json.profile_confirmed, true);
});

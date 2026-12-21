const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/spam.cjs');
const C = require('../lib/contracts.cjs');

test('Jev request contains all eight typed questions and a structured state', () => {
  const req = C.buildJevRequest({
    message: 'I want bachelor in Korea, IELTS 6.5',
    student: { full_name: 'Rahim', target_program: 'BACHELOR' },
    conversation: { language: 'en' },
    pendingQuestion: 'GPA and scale'
  });
  assert.equal(Object.keys(req.questions).length, 8);
  assert.equal(req.questions.language.type, 'choice');
  assert.equal(req.questions.is_spam.type, 'noul');
  assert.equal(req.questions.frustration.type, 'score');
  assert.equal(req.state.message, 'I want bachelor in Korea, IELTS 6.5');
});

test('Jev response normalises choices, noul thresholds and scores', () => {
  const out = C.normalizeJevResponse({
    answers: {
      language: { type: 'choice', choice: 'banglish', confidence: 0.9 },
      intent: { type: 'choice', choice: 'provide_info', confidence: 0.8 },
      wants_human: { type: 'noul', noul: 0.1 },
      is_spam: { type: 'noul', noul: 0.05 },
      answers_pending: { type: 'noul', noul: 0.9 },
      has_profile_data: { type: 'noul', noul: 0.95 },
      frustration: { type: 'score', score: 0.2 },
      urgency: { type: 'score', score: 0.1 }
    }
  });
  assert.equal(out.ok, true);
  assert.equal(out.language, 'banglish');
  assert.equal(out.intent, 'provide_info');
  assert.equal(out.answersPending, true);
  assert.equal(out.hasProfileData, true);
  assert.equal(out.wantsHuman, false);
});

test('a 402 Jev response is a clean failure, not a crash', () => {
  const out = C.normalizeJevResponse({ error: { message: 'Insufficient balance' } });
  assert.equal(out.ok, false);
  assert.match(out.error, /Insufficient/);
});

test('fallback decisions still classify human, spam and language', () => {
  assert.equal(C.fallbackDecisions({ message: 'ami counselor er sathe kotha bolte chai' }).wantsHuman, true);
  assert.equal(C.fallbackDecisions({ message: 'Buy crypto now https://x.example' }).intent, 'spam');
  assert.equal(C.fallbackDecisions({ message: 'আমি পড়তে চাই' }).language, 'bn');
});

test('extraction validation drops unknown fields and keeps typed values', () => {
  const out = C.validateExtraction({
    fields: {
      full_name: { value: 'Rahim', confidence: 0.95, evidence: 'my name is Rahim' },
      gpa: { value: 4.5, confidence: 0.9, evidence: 'GPA 4.5' },
      invented_field: { value: 'x', confidence: 1 }
    },
    language: 'en',
    intent: 'provide_info',
    asks_for_human: false,
    is_spam: false
  });
  assert.equal(out.fields.full_name.value, 'Rahim');
  assert.equal(out.fields.gpa.value, 4.5);
  assert.equal(out.fields.invented_field, undefined);
  assert.ok(out.errors.includes('unknown_field:invented_field'));
  assert.equal(out.ok, false);
});

test('extraction prompt asks for strict JSON and includes the current profile', () => {
  const p = C.buildExtractionPrompt({ message: 'GPA 4.5/5', student: { full_name: 'Rahim', gpa: 4.5 }, pendingQuestion: 'English score', model: 'mock' });
  assert.equal(p.body.response_format.type, 'json_object');
  assert.match(p.system, /Return ONLY a JSON object/);
  assert.match(p.user, /Rahim/);
});

test('reply payload validation rejects empty content', () => {
  assert.equal(C.validateReplyPayload({ reply: '' }).ok, false);
  assert.equal(C.validateReplyPayload({ reply: 'Hello' }).ok, true);
});

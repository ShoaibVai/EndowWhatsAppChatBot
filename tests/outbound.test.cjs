const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
require('../lib/outbound.cjs');

const EG = globalThis.EG;
const O = EG.outbound;
const L = EG.leadstate;

function stateWith(fields) {
  const s = L.empty(1700000000000);
  s.fields = fields || {};
  return s;
}

function codes(result) {
  return result.violations.map((v) => v.code);
}

test('the forbidden-phrase blocklist blocks every listed phrase', () => {
  const phrases = O.FORBIDDEN;
  assert.ok(phrases.length >= 25);
  for (const phrase of phrases) {
    const hits = O.matchesForbidden('Quick check — ' + phrase + '?');
    assert.ok(hits.length > 0, 'not blocked: ' + phrase);
  }
});

test('forbidden phrases are blocked in Bangla and Banglish too', () => {
  for (const text of ['তথ্যগুলো ঠিক আছে?', 'একবার কনফার্ম করে দিন', 'details gulo thik ache?', 'ekbar confirm koren', 'abar confirm lagbe na']) {
    assert.ok(O.matchesForbidden(text).length > 0, text);
  }
});

test('a clean, short, specific reply passes', () => {
  const s = stateWith({ programme_level: { value: 'BACHELORS', confirmed: true, source: 'user_typed' } });
  const r = O.validate({ text: 'Got it. What’s your HSC year and result?', state: s, history: [], isFirst: false, language: 'en' });
  assert.deepEqual(r.violations, []);
  assert.equal(r.ok, true);
});

test('item 1: asking for a field that already has a value is blocked', () => {
  const s = stateWith({ hsc: { value: { year: 2021, gpa: 4.83, scale: 5 }, confirmed: true, source: 'user_typed' } });
  const r = O.validate({ text: 'What’s your HSC year and result?', state: s, history: [], language: 'en' });
  assert.ok(codes(r).indexOf('reask:hsc') > -1);
});

test('item 1: asking to confirm an already confirmed field is blocked', () => {
  const s = stateWith({ programme_level: { value: 'MASTERS', confirmed: true, source: 'user_typed' } });
  s.confirmations = 1;
  const r = O.validate({ text: 'Is that correct?', state: s, history: [], language: 'en' });
  assert.ok(codes(r).indexOf('confirm_twice') > -1);
  assert.ok(codes(r).indexOf('reconfirm') > -1);
});

test('item 1: confirmations stay blocked after the user opts out', () => {
  const s = stateWith({});
  s.confirm_disabled = true;
  const r = O.validate({ text: 'Just to confirm, your name is Shoaib?', state: s, history: [], language: 'en' });
  assert.ok(codes(r).indexOf('confirm_disabled') > -1);
});

test('item 2: "Hi <Name>" is allowed only on the first message', () => {
  const s = stateWith({ name: { value: 'Shoaib Ahmed', confirmed: true, source: 'user_typed' } });
  const first = O.validate({ text: 'Hi Shoaib — which level are you applying for?', state: s, history: [], isFirst: true, name: 'Shoaib Ahmed', language: 'en' });
  assert.deepEqual(first.violations, []);
  const later = O.validate({ text: 'Hi Shoaib — which level are you applying for?', state: s, history: ['Earlier message.'], isFirst: false, name: 'Shoaib Ahmed', language: 'en' });
  assert.ok(codes(later).indexOf('greeting_name') > -1);
});

test('item 3: more than one thank-you per conversation is blocked', () => {
  const s = stateWith({});
  s.thanks_used = 1;
  const r = O.validate({ text: 'Thanks — what’s your intake?', state: s, history: [], language: 'en', thanksBudget: 1 });
  assert.ok(codes(r).indexOf('thanks_overflow') > -1);
});

test('item 3: an unearned thank-you is blocked', () => {
  const r = O.validate({ text: 'Thanks for sharing. What’s your intake?', state: stateWith({}), history: [], language: 'en', thanksEarned: false });
  assert.ok(codes(r).indexOf('thanks_unearned') > -1);
});

test('item 4: every forbidden phrase produces a violation through validate()', () => {
  const s = stateWith({});
  for (const phrase of O.FORBIDDEN) {
    const r = O.validate({ text: 'Okay. ' + phrase + '.', state: s, history: [], language: 'en' });
    assert.ok(codes(r).indexOf('forbidden_phrase') > -1, phrase);
  }
});

test('item 5: more than three sentences is too long, but a summary is exempt', () => {
  const s = stateWith({});
  const long = 'One thing. Two things. Three things. Four things.';
  assert.ok(codes(O.validate({ text: long, state: s, history: [], language: 'en' })).indexOf('too_long') > -1);
  assert.deepEqual(O.validate({ text: long, state: s, history: [], language: 'en', isSummary: true }).violations, []);
});

test('item 5: up to three bundled questions pass, more than three are blocked', () => {
  const s = stateWith({});
  const okThree = O.validate({ text: 'Could you share your IELTS status? What is your full name? And what is your date of birth?', state: s, history: [], language: 'en' });
  assert.ok(codes(okThree).indexOf('too_many_questions') < 0);
  const tooMany = O.validate({ text: 'Which program? Which exam? What GPA? When did you pass?', state: s, history: [], language: 'en' });
  assert.ok(codes(tooMany).indexOf('too_many_questions') > -1);
  const explicitOne = O.validate({ text: 'Got it. What’s your HSC year? And your SSC year?', state: s, history: [], language: 'en', maxQuestions: 1 });
  assert.ok(codes(explicitOne).indexOf('too_many_questions') > -1);
});

test('item 6: an identical message and a repeated opener are blocked', () => {
  const s = stateWith({});
  const identical = O.validate({ text: 'Got it. What’s your intake?', state: s, history: ['Got it. What’s your intake?'], language: 'en' });
  assert.ok(codes(identical).indexOf('duplicate_message') > -1);
  const opener = O.validate({ text: 'Got it. Which country are you from?', state: s, history: ['Got it. What’s your intake?'], language: 'en' });
  assert.ok(codes(opener).indexOf('same_opener') > -1);
});

test('item 6: reusing the same template variation is blocked', () => {
  const s = stateWith({});
  const r = O.validate({ text: 'Which intake?', state: s, history: [], language: 'en', templateId: 'tpl_x', previousTemplateId: 'tpl_x' });
  assert.ok(codes(r).indexOf('same_template') > -1);
});

test('item 6: a recently sent body hash is blocked even outside the 5-minute window', () => {
  const s = stateWith({});
  const text = 'Ektu mone koriye di: EAP check e aro duto detail lagbe, jokhon somoy paben.';
  const h = globalThis.EG.util.hash(globalThis.EG.util.normalizeText(text));
  const r = O.validate({ text, state: s, history: [], language: 'banglish', recentHashes: [h] });
  assert.ok(codes(r).indexOf('duplicate_message') > -1);
  const fresh = O.validate({ text: 'Kono tara nei, apnar EAP enquiry jokhon khushi tokhon continue korte parben.', state: s, history: [], language: 'banglish', recentHashes: [h] });
  assert.ok(codes(fresh).indexOf('duplicate_message') < 0);
});

test('item 6: the engine reply id is not a template variation', () => {
  const s = stateWith({});
  const r = O.validate({ text: 'Which intake?', state: s, history: [], language: 'en', templateId: 'engine', previousTemplateId: 'engine' });
  assert.ok(codes(r).indexOf('same_template') < 0);
});

test('a Bengali reply must be in Bengali script and Banglish must avoid Bengali script', () => {
  const r = O.validate({ text: 'Which intake?', state: stateWith({}), history: [], language: 'bn' });
  assert.ok(codes(r).indexOf('language_mismatch') > -1);
  const bl = O.validate({ text: 'Apni kon program-e interested — সহ?', state: stateWith({}), history: [], language: 'banglish' });
  assert.ok(codes(bl).indexOf('language_mismatch') > -1);
});

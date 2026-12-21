const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
const T = require('../lib/templates.cjs');

function templates() {
  const out = [];
  for (const lang of ['en', 'bn', 'banglish']) {
    for (let i = 1; i <= 10; i++) {
      out.push({
        template_id: 'tpl_ask_profile_' + lang + '_' + String(i).padStart(2, '0'),
        category: 'ask_profile',
        language: lang,
        variation_no: i,
        body: 'Hello {{name}}, please share {{questions}}.',
        active: true
      });
    }
  }
  return out;
}

test('slot filling removes unknown slots instead of leaking braces', () => {
  const out = T.fill('Hi {{name}}, {{missing}} {{unknown}}', { name: 'Rahim' });
  assert.equal(out, 'Hi Rahim,');
});

test('template selection is deterministic and avoids the recent ids', () => {
  const list = templates();
  const a = T.selectTemplate({ templates: list, category: 'ask_profile', language: 'en', recentIds: [], seed: 'chat1' });
  const b = T.selectTemplate({ templates: list, category: 'ask_profile', language: 'en', recentIds: [], seed: 'chat1' });
  assert.equal(a.template_id, b.template_id);
  const recent = Array.from({ length: 9 }, (_, i) => 'tpl_ask_profile_en_' + String(i + 1).padStart(2, '0'));
  const c = T.selectTemplate({ templates: list, category: 'ask_profile', language: 'en', recentIds: recent, seed: 'chat1' });
  assert.equal(c.template_id, 'tpl_ask_profile_en_10');
});

test('language selection falls back to English rather than failing', () => {
  const list = templates().filter((t) => t.language === 'en');
  const out = T.selectTemplate({ templates: list, category: 'ask_profile', language: 'bn', recentIds: [], seed: 'x' });
  assert.equal(out.language, 'en');
});

test('follow-up rotation: a changed seed picks different variations and recent ids stay excluded', () => {
  const list = templates().filter((t) => t.language === 'banglish');
  const picks = new Set();
  for (let n = 0; n < 10; n++) {
    picks.add(T.selectTemplate({ templates: list, category: 'ask_profile', language: 'banglish', recentIds: [], seed: 'chat1|followup|' + n }).template_id);
  }
  assert.ok(picks.size > 1, 'nudge seed should vary the selected template');
  const first = T.selectTemplate({ templates: list, category: 'ask_profile', language: 'banglish', recentIds: [], seed: 'chat1|followup|0' });
  const next = T.selectTemplate({ templates: list, category: 'ask_profile', language: 'banglish', recentIds: [first.template_id], seed: 'chat1|followup|0' });
  assert.notEqual(next.template_id, first.template_id);
});

test('a compliant reply passes the guard', () => {
  const out = T.validateReply({
    text: 'Hi Rahim, your GPA 4.5/5 and IELTS 6.5 meet the minimum. Would you like to continue?',
    facts: { gpa: 4.5, scale: 5, ielts: 6.5 },
    language: 'en',
    maxQuestions: 2,
    maxChars: 700
  });
  assert.equal(out.ok, true);
});

test('a new number, a promise and too many questions are rejected', () => {
  assert.equal(T.validateReply({ text: 'Your GPA is 5.0', facts: { gpa: 4.5 }, language: 'en' }).ok, false);
  assert.equal(T.validateReply({ text: 'We guarantee admission', facts: {}, language: 'en' }).ok, false);
  assert.equal(T.validateReply({ text: 'Do you want A? Do you want B? Do you want C?', facts: {}, language: 'en', maxQuestions: 2 }).ok, false);
});

test('Bengali language requires Bengali script', () => {
  assert.equal(T.validateReply({ text: 'Hello, how are you?', facts: {}, language: 'bn' }).ok, false);
  assert.equal(T.validateReply({ text: 'আপনি কেমন আছেন?', facts: {}, language: 'bn' }).ok, true);
});

test('an unapproved university name is rejected', () => {
  const out = T.validateReply({
    text: 'You should apply to Harvard University.',
    facts: {},
    language: 'en',
    universities: ['Seoul National University']
  });
  assert.equal(out.ok, false);
  assert.ok(out.reasons.includes('unapproved_university'));
});

test('deterministic categories never call the wording model', () => {
  assert.equal(T.isDeterministicCategory('human_takeover'), true);
  assert.equal(T.isDeterministicCategory('eligible'), false);
});

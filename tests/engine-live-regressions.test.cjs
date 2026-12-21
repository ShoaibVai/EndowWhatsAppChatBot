const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/state.cjs');
require('../lib/spam.cjs');
require('../lib/contracts.cjs');
require('../lib/templates.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
require('../lib/outbound.cjs');
require('../lib/engine.cjs');

const EG = globalThis.EG;
const L = EG.leadstate;

function turn(state, text, opts) {
  const o = opts || {};
  return EG.engine.runTurn({
    state, text, kind: 'text',
    extraction: o.extraction || { fields: {}, language: 'en', intent: '' },
    jev: o.jev || {},
    isFirst: o.isFirst === true,
    chatId: '8801000000000@c.us',
    now: o.now || 1700000000000,
    conversationLanguage: o.conversationLanguage || 'en'
  });
}

test('a question is answered even when the same message also carries profile data', () => {
  let s = turn(L.empty(), 'HSC 2021 4.83/5, bachelor in civil engineering', { isFirst: true }).state;
  const out = turn(s, 'how much are the fees?', { extraction: { fields: { programme_field: { value: 'Civil Engineering', confidence: 0.9 } }, language: 'en', intent: 'ask_question' } });
  assert.ok(/tuition|fee|counselor/i.test(out.reply.text), out.reply.text);
  assert.ok(/date of birth|English test|full name/i.test(out.reply.text), out.reply.text);
});

test('intake mentioned as a fact does not trigger a redundant intake explainer', () => {
  const msg = "Bachelor's in computer science from Bangladesh, HSC 2021 4.83/5, SSC 2019 4.72/5, IELTS 6.5, March 2027, DOB 12 May 2004, name is Shoaib Ahmed";
  const out = turn(L.empty(), msg, { isFirst: true });
  assert.equal(out.action, 'final');
  assert.ok(out.reply.text.indexOf('next big intake') < 0, out.reply.text);
});

test('"IELTS নেই" is read as no English test, not as an IELTS score request', () => {
  const out = turn(L.empty(), 'IELTS নেই', { isFirst: true, conversationLanguage: 'bn' });
  assert.equal(out.state.fields.language.value.test, 'none');
});

test('the session language sticks once the student writes Bangla', () => {
  let s = turn(L.empty(), 'হ্যালো, আমি কোরিয়ায় পড়তে চাই', { isFirst: true }).state;
  const out = turn(s, 'HSC 2021, GPA 4.8/5', { conversationLanguage: 'bn', jev: { language: 'en' } });
  assert.equal(out.language, 'bn');
  assert.ok(/[\u0980-\u09ff]/.test(out.reply.text));
});

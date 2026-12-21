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
const E = EG.engine;
const NOW = 1700000000000;

function askCountTotal(state) {
  let n = 0;
  for (const k of Object.keys(state.fields || {})) {
    n += (state.fields[k] && state.fields[k].ask_count) || 0;
  }
  return n;
}

// 1. "hi" -> warm-up only: no intake question, nothing marked asked.
test('warmup: the first message gets the warm-up only, no intake question', () => {
  const out = E.runTurn({ text: 'hi', isFirst: true, packedQuestions: true, chatId: '9990001@c.us', now: NOW });
  assert.strictEqual(out.action, 'warmup');
  assert.strictEqual(out.state.turns, 1);
  assert.strictEqual(out.state.warmup_sent, true);
  assert.strictEqual(out.state.pending, null);
  assert.strictEqual(askCountTotal(out.state), 0, 'no field may be marked asked on the warm-up turn');
  assert.strictEqual(out.reply.prompt_key, '');
  assert.strictEqual((out.reply.fields || []).length, 0);
  assert.strictEqual((out.reply.text.match(/\?/g) || []).length, 1, 'exactly one open question: ' + out.reply.text);
  assert.doesNotMatch(out.reply.text, /Reply STOP/i, 'no SMS STOP footer clutter on the first reply');
});

// 2. Turn 2 question -> answer first, then the packed intake.
test('warmup: turn 2 answers the question first, then asks the packed intake', () => {
  const warm = E.runTurn({ text: 'hi', isFirst: true, packedQuestions: true, chatId: '9990002@c.us', now: NOW });
  const out = E.runTurn({ state: warm.state, text: 'how much are the fees?', isFirst: false, packedQuestions: true, chatId: '9990002@c.us', now: NOW + 60000 });
  assert.strictEqual(out.action, 'ask');
  const firstLine = out.reply.text.split('\n')[0];
  assert.ok(/tuition|fee|counselor/i.test(firstLine), 'answer comes first: ' + firstLine);
  assert.ok(
    out.reply.text.includes('Ja lagbe') || out.reply.text.includes('We still need') || out.reply.text.includes('Shudhu egulo baki'),
    out.reply.text
  );
});

// 3. Statement of intent -> warm-up acknowledges Korea, no intake.
test('warmup: a first-message statement of intent gets the warm-up, not the intake', () => {
  const out = E.runTurn({ text: 'Korea te porte chai', isFirst: true, packedQuestions: true, chatId: '9990003@c.us', now: NOW });
  assert.strictEqual(out.action, 'warmup');
  assert.strictEqual(out.reply.prompt_key, '');
  assert.strictEqual(out.state.warmup_sent, true);
  assert.strictEqual(out.state.pending, null);
  assert.ok(/South Korea|Korea/i.test(out.reply.text), out.reply.text);
  assert.ok(!out.reply.text.includes('Ja lagbe'), out.reply.text);
});

// 4. First-message fee question -> counselor-confirms answer, one question, no intake.
test('warmup: a first-message fee question is answered, then one open question, no intake', () => {
  const out = E.runTurn({ text: 'salam, fee koto?', isFirst: true, packedQuestions: true, chatId: '9990004@c.us', now: NOW });
  assert.strictEqual(out.action, 'warmup');
  assert.strictEqual(out.reply.prompt_key, '');
  assert.ok(/counselor|fee|tuition/i.test(out.reply.text), out.reply.text);
  assert.ok(!out.reply.text.includes('Ja lagbe'), out.reply.text);
  assert.ok(!out.reply.text.includes('We still need'), out.reply.text);
  assert.strictEqual((out.reply.text.match(/\?/g) || []).length, 1, 'exactly one open question: ' + out.reply.text);
});

// 5. Returning lead after >8h with warmup_sent -> normal path, no second warm-up.
test('warmup: a returning lead with warmup_sent never gets a second warm-up', () => {
  const warm = E.runTurn({ text: 'hi', isFirst: true, packedQuestions: true, chatId: '9990005@c.us', now: NOW });
  const out = E.runTurn({ state: warm.state, text: 'ok', isFirst: false, packedQuestions: true, chatId: '9990005@c.us', now: NOW + 9 * 3600 * 1000 });
  assert.notStrictEqual(out.action, 'warmup');
  assert.ok(out.reply.prompt_key, 'expected a real intake prompt, got: ' + out.reply.text);
  assert.notStrictEqual(out.reply.text, warm.reply.text);
});

// 6. Opt-out and human handoff on turn 1 still win over the warm-up.
test('warmup: opt-out and human handoff still work on the first message', () => {
  const opt = E.runTurn({ text: 'STOP', isFirst: true, chatId: '9990006a@c.us', now: NOW });
  assert.strictEqual(opt.action, 'optout');
  const human = E.runTurn({
    text: 'I want to talk to a counselor',
    isFirst: true,
    extraction: { asksForHuman: true },
    chatId: '9990006b@c.us',
    now: NOW
  });
  assert.strictEqual(human.action, 'human');
});

// 7. The warm-up text passes the EG-06 outbound reply guards.
test('warmup: the warm-up text passes the outbound reply guards', () => {
  const out = E.runTurn({ text: 'hello', isFirst: true, packedQuestions: true, chatId: '9990007@c.us', now: NOW });
  const v = EG.outbound.validate({
    text: out.reply.text,
    state: out.state,
    isFirst: true,
    isSummary: false,
    isPacked: false,
    language: out.language === 'bn' ? 'bn' : 'en',
    history: []
  });
  assert.strictEqual(v.ok, true, JSON.stringify(v.violations) + '\n---\n' + out.reply.text);
});

// 8. A first-message question must still pass the guard (answer + tail + consent).
test('warmup: a first-message question is delivered within the reply guard', () => {
  const cases = ['what is EAP at Hanseo?', 'how much are the fees?', 'what is the exact deadline for March intake?', 'can you guarantee me a visa?'];
  for (const q of cases) {
    const out = E.runTurn({ text: q, isFirst: true, packedQuestions: true, chatId: '9990008@c.us', now: NOW });
    assert.strictEqual(out.action, 'warmup', q);
    const v = EG.outbound.validate({
      text: out.reply.text,
      state: out.state,
      isFirst: true,
      isSummary: false,
      isPacked: false,
      language: out.language === 'bn' ? 'bn' : 'en',
      history: []
    });
    assert.strictEqual(v.ok, true, q + ' -> ' + JSON.stringify(v.violations) + '\n' + out.reply.text);
    assert.ok(/Endow Global Education/.test(out.reply.text), 'warm-up intro kept: ' + out.reply.text);
    assert.strictEqual((out.reply.text.match(/\?/g) || []).length, 1, 'exactly one question: ' + out.reply.text);
    const sents = EG.outbound.sentencesOf(out.reply.text).filter((s) => /\w|[\u0980-\u09ff]/.test(s));
    assert.ok(sents.length <= 3, 'at most three sentences (' + sents.length + '):\n' + out.reply.text);
  }
});

// 9. A pure greeting is not treated as a content question (no answer prepended).
test('warmup: a greeting without a question does not get an answer prepended', () => {
  const out = E.runTurn({ text: 'salam bhai, kemon achen', isFirst: true, packedQuestions: true, chatId: '9990009@c.us', now: NOW });
  assert.strictEqual(out.action, 'warmup');
  assert.ok(!/counselor|thikvabe bolte|কাউন্সেলর|ঠিকভাবে বলতে/i.test(out.reply.text), 'no generic answer prepended: ' + out.reply.text);
  const v = EG.outbound.validate({
    text: out.reply.text,
    state: out.state,
    isFirst: true,
    isSummary: false,
    isPacked: false,
    language: out.language === 'bn' ? 'bn' : 'en',
    history: []
  });
  assert.strictEqual(v.ok, true, JSON.stringify(v.violations) + '\n' + out.reply.text);
});

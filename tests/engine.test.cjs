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
const L = EG.leadstate;

function turn(state, text, opts) {
  const o = opts || {};
  return E.runTurn({
    state: state,
    text: text,
    kind: o.kind || 'text',
    extraction: o.extraction || { fields: {}, language: o.language || 'en', intent: o.intent || '', corrections: [] },
    jev: o.jev || {},
    isFirst: o.isFirst === true,
    chatId: '8801000000000@c.us',
    now: o.now || 1700000000000
  });
}

test('a single long message is fully extracted and answered with one summary', () => {
  const out = turn(L.empty(), "Hi, I'm Shoaib Ahmed. I want to do a bachelor's in computer science in Korea. I'm from Bangladesh. HSC 2021 GPA 4.83/5, SSC 2019 4.72/5. No IELTS yet. March 2027 intake. DOB 12 May 2004.", { isFirst: true });
  assert.equal(out.action, 'final');
  assert.equal(out.state.fields.programme_level.value, 'BACHELORS');
  assert.equal(out.state.fields.programme_field.value, 'Computer Science');
  assert.equal(out.state.fields.country.value, 'Bangladesh');
  assert.equal(out.state.fields.language.value.test, 'none');
  assert.equal(out.state.fields.intake.value, '2027-03');
  assert.equal(out.state.fields.dob.value, '2004-05-12');
  assert.equal(out.state.fields.name.value, 'Shoaib Ahmed');
  assert.ok(out.reply.isSummary);
  assert.ok(out.reply.text.indexOf('?') < 0);
  assert.equal(out.state.summary_sent, true);
});

test('one fact per message never repeats a question already answered', () => {
  let s = L.empty();
  let last = null;
  const seen = [];
  const script = ['hi', "Bachelor's", 'HSC 2021, 4.83/5', '12 May 2004', 'no ielts', 'Shoaib Ahmed'];
  for (const [i, text] of script.entries()) {
    const out = turn(s, text, { isFirst: i === 0 });
    s = out.state;
    last = out;
    assert.ok(EG.outbound.validate({ text: out.reply.text, state: s, history: seen, isFirst: i === 0, name: L.rawValue(s, 'name') }).ok, 'violation on turn ' + i + ': ' + out.reply.text);
    seen.push(out.reply.text);
  }
  assert.equal(s.summary_sent, true);
  assert.equal(last.action, 'final');
});

test('the level is never asked twice', () => {
  let s = turn(L.empty(), 'bachelor', { isFirst: true }).state;
  const out = turn(s, 'computer science');
  assert.notEqual(out.reply.field, 'programme_level');
  assert.notEqual((out.reply.text || '').toLowerCase(), 'which level');
});

test('a correction is acknowledged in a few words and the flow continues', () => {
  let s = turn(L.empty(), "bachelor's in computer science", { isFirst: true }).state;
  const out = turn(s, "actually make it master's");
  assert.equal(out.state.fields.programme_level.value, 'MASTERS');
  assert.equal(out.corrections.length, 1);
  assert.ok(/fixed|changed|updated/i.test(out.reply.text), out.reply.text);
  assert.notEqual(out.reply.field, 'programme_level');
  assert.equal(out.reply.isSummary, undefined);
});

test('"stop asking me to confirm" disables confirmations and continues', () => {
  let s = turn(L.empty(), 'bachelor', { isFirst: true }).state;
  const out = turn(s, 'stop asking me to confirm, just tell me what you need');
  assert.equal(out.state.confirm_disabled, true);
  assert.ok(/won.t ask|no more|stop/i.test(out.reply.text));
  assert.ok(out.reply.field);
});

test('a question is answered first, then the next prompt is asked', () => {
  let s = turn(L.empty(), 'HSC 2021 4.83/5, bachelor in computer science', { isFirst: true }).state;
  const out = turn(s, 'how much are the fees?');
  assert.ok(/tuition|fee|counselor/i.test(out.reply.text));
  assert.ok(/date of birth|English test|full name/i.test(out.reply.text));
  assert.ok(EG.outbound.validate({ text: out.reply.text, state: out.state, history: ["Got it. What do you want to study there?"], language: 'en' }).ok);
});

test('an impatient "just tell me which uni" hands over to a counselor', () => {
  let s = turn(L.empty(), 'bachelor in computer science', { isFirst: true }).state;
  const out = turn(s, 'just tell me which uni');
  assert.equal(out.action, 'human');
  assert.ok(/university|counselor|shortlist/i.test(out.reply.text));
});

test('a voice note without text asks for text and does not advance the profile', () => {
  const before = L.empty();
  const out = turn(before, '', { kind: 'media' });
  assert.equal(out.action, 'media');
  assert.ok(/type|voice|text/i.test(out.reply.text));
  assert.equal(Object.keys(out.state.fields).length, 0);
});

test('Bangla input gets a Bengali question', () => {
  const out = turn(L.empty(), 'হ্যালো, আমি কোরিয়ায় পড়তে চাই', { isFirst: true });
  assert.equal(out.language, 'bn');
  assert.ok(/[\u0980-\u09FF]/.test(out.reply.text));
});

test('an emoji-only message gets a human nudge, not a template', () => {
  const out = turn(L.empty(), '👍');
  assert.ok(/type|catch|বুঝলাম/i.test(out.reply.text));
});

test('a returning lead is loaded from storage and not asked for known fields', () => {
  let s = L.empty();
  s = L.apply(s, L.parseText("Bachelor's in Computer Science from Bangladesh, HSC 2021 4.83/5, SSC 2019 4.72/5, IELTS 6.5, March 2027, DOB 12 May 2004, name is Shoaib Ahmed").candidates, { text: '' }).state;
  const student = L.toStudent({ student_id: 'x' }, s);
  const loaded = L.load({ lead: s }, student);
  const out = turn(loaded, 'hi again', { isFirst: true });
  assert.equal(out.action, 'final');
  assert.equal(out.state.fields.hsc.value.year, 2021);
});

test('after the summary, a follow-up question is answered without replaying the summary', () => {
  let s = turn(L.empty(), "Bachelor's in computer science from Bangladesh, HSC 2021 4.83/5, SSC 2019 4.72/5, no IELTS, March 2027, DOB 12 May 2004, name is Shoaib Ahmed", { isFirst: true }).state;
  const out = turn(s, 'yes that is right, now what about scholarships?');
  assert.notEqual(out.action, 'final');
  assert.ok(/scholarship|merit/i.test(out.reply.text));
  assert.ok(out.reply.text.indexOf('•') < 0);
});

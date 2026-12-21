const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
require('../lib/outbound.cjs');

const EG = globalThis.EG;
const V = EG.voice;
const L = EG.leadstate;
const O = EG.outbound;

function emptyState() {
  return L.empty(1700000000000);
}

test('twenty consecutive questions never repeat an opener and never say thanks', () => {
  const qs = ['programme_level', 'programme_field', 'country', 'hsc', 'ssc', 'bachelor', 'masters', 'language', 'intake', 'dob', 'name'];
  let s = emptyState();
  const history = [];
  let previous = '';
  for (let i = 0; i < 22; i++) {
    const field = qs[i % qs.length];
    const reply = V.composeAsk(s, { field: field, sub: '' }, { language: 'en', seed: 'seed' + i, attempt: 0 });
    assert.ok(!/thank/i.test(reply.text), 'thanks in: ' + reply.text);
    assert.ok(O.matchesForbidden(reply.text).length === 0, 'forbidden in: ' + reply.text);
    const opener = O.openerOf(reply.text);
    if (previous) assert.notEqual(opener, previous, 'same opener twice: ' + reply.text);
    previous = opener;
    s.last_openers = [opener];
    history.push(reply.text);
  }
});

test('every question bank has ten structural variants (anti-spam rule intact)', () => {
  for (const field of Object.keys(V.Q)) {
    assert.equal(V.Q[field].en.length, 10, field);
  }
});

test('the final summary is one message with bullets, a named counselor and no question', () => {
  let s = emptyState();
  s = L.apply(s, L.parseText("Bachelor's in Computer Science from Bangladesh, HSC 2021 4.83/5, SSC 2019 4.72/5, IELTS 6.5, March 2027, DOB 12 May 2004, name is Shoaib Ahmed").candidates, { text: '' }).state;
  const final = V.composeFinal(s, { language: 'en', counselorName: 'Rina Akter', eligibilityCategory: 'Eligible' });
  assert.ok(final.text.indexOf('Rina Akter') > -1);
  assert.ok(final.text.indexOf('•') > -1);
  assert.ok(final.text.indexOf('?') < 0);
  assert.ok(O.matchesForbidden(final.text).length === 0);
  assert.ok(!/thank/i.test(final.text));
  assert.equal(final.opener, 'okay');
});

test('the over-30 rejection is explicit in every language and makes no counselor promise', () => {
  for (const language of ['en', 'bn', 'banglish']) {
    const final = V.composeFinal(emptyState(), {
      language: language,
      eligibilityCategory: 'Not Eligible',
      ageOver: true,
      ageLimit: 30
    });
    assert.ok(/30|৩০/.test(final.text), language + ' must state the limit: ' + final.text);
    assert.ok(!/counselor|কাউন্সেলর/i.test(final.text), language + ' must not promise a counselor: ' + final.text);
    assert.ok(!/alternative|বিকল্প|bikolpo/i.test(final.text), language + ' must not offer an alternative programme: ' + final.text);
    assert.equal(final.text.indexOf('?'), -1, language + ': ' + final.text);
    assert.equal(O.matchesForbidden(final.text).length, 0, language + ': ' + final.text);
  }
});

test('the alternative-programme path stays for a normal rejection but not for the age cap', () => {
  let s = emptyState();
  s = L.apply(s, [{ field: 'programme_level', value: 'MASTER' }, { field: 'last_education', value: 'hsc' }, { field: 'name', value: 'Test' }], { text: '' }).state;
  assert.equal(L.eligibilityFor(s), 'NOT_ELIGIBLE');
  const normal = V.composeFinal(s, { language: 'en', eligibilityCategory: 'Not Eligible' });
  assert.ok(/alternative program review/i.test(normal.text), normal.text);
  const age = V.composeFinal(s, { language: 'en', eligibilityCategory: 'Not Eligible', ageOver: true, ageLimit: 30 });
  assert.ok(!/alternative/i.test(age.text), age.text);
});

test('answers are safe, specific and never invent a fee', () => {
  const topics = ['fees', 'visa', 'deadline', 'scholarship', 'university', 'part_time', 'accommodation', 'korean', 'generic'];
  for (const topic of topics) {
    const a = V.composeAnswer(emptyState(), topic, { field: 'intake', sub: '' }, { language: 'en' });
    assert.ok(!/[$€£]\s?\d|\bUSD\b|\bBDT\b/i.test(a.text), 'money amount in ' + topic + ': ' + a.text);
    assert.ok(O.matchesForbidden(a.text).length === 0);
    assert.equal(O.validate({ text: a.text, state: emptyState(), history: [], language: 'en' }).ok, true, a.text);
  }
});

test('the final summary follows the student language', () => {
  let s = emptyState();
  s = L.apply(s, L.parseText("ব্যাচেলর, কম্পিউটার সায়েন্স, বাংলাদেশ, HSC 2021 4.8/5, SSC 2019 4.7/5, IELTS নেই, মার্চ ২০২৭, ২০০৩-০৫-০৫, আমার নাম রাকিব হাসান").candidates, { text: '' }).state;
  const bn = V.composeFinal(s, { language: 'bn', counselorName: 'Rina Akter', eligibilityCategory: 'Insufficient Information' });
  assert.ok(/[\u0980-\u09ff]/.test(bn.text));
  assert.ok(bn.text.indexOf('Preliminary check') < 0, bn.text);
  assert.ok(bn.text.indexOf('Rina Akter') > -1);
  const bl = V.composeFinal(s, { language: 'banglish', counselorName: 'Rina Akter', eligibilityCategory: 'Eligible' });
  assert.ok(bl.text.indexOf('Preliminary check') > -1);
  assert.ok(/message korben/.test(bl.text));
});

test('Bengali and Banglish replies use the right script', () => {
  const bn = V.composeAsk(emptyState(), { field: 'hsc' }, { language: 'bn' });
  assert.ok(/[\u0980-\u09FF]/.test(bn.text));
  const bl = V.composeAsk(emptyState(), { field: 'hsc' }, { language: 'banglish' });
  assert.ok(!/[\u0980-\u09FF]/.test(bl.text));
  assert.ok(/HSC/.test(bl.text));
});

test('regeneration changes the reply and honours the violation feedback', () => {
  const s = emptyState();
  s.last_openers = ['got'];
  const first = V.composeAsk(s, { field: 'intake' }, { language: 'en', seed: 'x', ack: 'Got it.' });
  const again = V.regenerate({ kind: 'ask', state: s, q: { field: 'intake' }, opts: { language: 'en', seed: 'x', ack: 'Got it.' } }, [{ code: 'same_opener' }]);
  assert.notEqual(first.text, again.text);
});

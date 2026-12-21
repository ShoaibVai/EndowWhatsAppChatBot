const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/leadstate.cjs');

const EG = globalThis.EG;
const L = EG.leadstate;

function fresh() {
  return L.empty(1700000000000);
}

test('a clearly typed value is accepted silently and confirmed', () => {
  const parsed = L.parseText("Bachelor's in Computer Science, HSC 2021 GPA 4.83/5");
  const out = L.apply(fresh(), parsed.candidates, { text: "Bachelor's in Computer Science, HSC 2021 GPA 4.83/5" });
  assert.equal(out.state.fields.programme_level.value, 'BACHELORS');
  assert.equal(out.state.fields.programme_level.confirmed, true);
  assert.equal(out.state.fields.programme_level.source, 'user_typed');
  assert.equal(out.state.fields.programme_field.value, 'Computer Science');
  assert.deepEqual(out.state.fields.hsc.value, { year: 2021, gpa: 4.83, scale: 5 });
  assert.equal(out.state.fields.hsc.confirmed, true);
  assert.ok(out.state.fields.hsc.asked_at !== undefined);
});

test('each field carries value, source, confirmed and asked_at', () => {
  const out = L.apply(fresh(), L.parseText('March 2027').candidates, { text: 'March 2027' });
  const e = out.state.fields.intake;
  assert.equal(e.value, '2027-03');
  assert.equal(e.source, 'user_typed');
  assert.equal(typeof e.confirmed, 'boolean');
  assert.ok(Object.prototype.hasOwnProperty.call(e, 'asked_at'));
});

test('inferred values are not confirmed', () => {
  const out = L.apply(fresh(), [{ field: 'ssc', value: { gpa: 4.5 }, source: 'inferred', confidence: 0.9 }], { text: '4.5' });
  assert.equal(out.state.fields.ssc.source, 'inferred');
  assert.equal(out.state.fields.ssc.confirmed, false);
});

test('a bare GPA without a scale still records the number and infers a sensible scale', () => {
  const out = L.apply(fresh(), [{ field: 'bachelor', value: { gpa: 3.5 }, source: 'user_typed', confidence: 0.9 }], { text: '3.5' });
  assert.equal(out.state.fields.bachelor.value.gpa, 3.5);
  assert.equal(out.state.fields.bachelor.value.scale, 4);
});

test('an implausible GPA over its scale is rejected rather than stored', () => {
  const out = L.apply(fresh(), [{ field: 'hsc', value: { year: 2021, gpa: 6, scale: 5 }, source: 'user_typed', confidence: 0.9 }], { text: 'GPA 6/5' });
  assert.ok(out.rejected.some((r) => r.reason === 'gpa_over_scale'));
  assert.equal(L.hasValue(out.state, 'hsc'), false);
});

test('an impossible year is rejected', () => {
  const out = L.apply(fresh(), [{ field: 'hsc', value: { year: 20022, gpa: 4, scale: 5 }, source: 'user_typed', confidence: 0.9 }], { text: 'HSC 20022' });
  assert.ok(out.rejected.some((r) => r.reason === 'year_range'));
});

test('never asks a field that already has a value', () => {
  let s = fresh();
  s = L.apply(s, [{ field: 'last_education', value: 'HSC', source: 'user_typed', confidence: 1 }], {}).state;
  s = L.apply(s, [{ field: 'programme_level', value: 'BACHELORS', source: 'user_typed', confidence: 1 }], {}).state;
  s = L.apply(s, [{ field: 'hsc', value: { year: 2021, gpa: 4.8, scale: 5 }, source: 'user_typed', confidence: 1 }], {}).state;
  const miss = L.missing(s);
  assert.ok(miss.indexOf('hsc') < 0);
  assert.ok(miss.indexOf('programme_level') < 0);
  assert.ok(miss.indexOf('last_education') < 0);
  assert.equal(L.nextQuestion(s).field, 'language');
  assert.deepEqual(L.nextPrompt(s).fields, ['language', 'name', 'dob']);
});

test('a correction overwrites the old value and is recorded', () => {
  let s = fresh();
  s = L.apply(s, [{ field: 'programme_level', value: 'BACHELORS', source: 'user_typed', confidence: 1 }], {}).state;
  const out = L.apply(s, L.parseText('actually make it masters').candidates, { text: 'actually make it masters', correctionCue: true });
  assert.equal(out.state.fields.programme_level.value, 'MASTERS');
  assert.equal(out.state.fields.programme_level.meta.corrected, true);
  assert.equal(out.state.fields.programme_level.meta.previous, 'BACHELORS');
  assert.equal(out.corrections.length, 1);
});

test('a conflicting value without a correction cue is ignored, not silently overwritten', () => {
  let s = fresh();
  s = L.apply(s, [{ field: 'country', value: 'Bangladesh', source: 'user_typed', confidence: 1 }], {}).state;
  const out = L.apply(s, [{ field: 'country', value: 'Nepal', source: 'user_typed', confidence: 0.9 }], { correctionCue: false });
  assert.equal(out.state.fields.country.value, 'Bangladesh');
  assert.equal(out.conflicts.length, 1);
});

test('"stop asking me to confirm" disables confirmations for the session', () => {
  const out = L.apply(fresh(), [], { text: 'stop asking me to confirm' });
  assert.equal(out.state.confirm_disabled, false);
  const s = L.disableConfirmations(fresh());
  assert.equal(s.confirm_disabled, true);
  assert.ok(s.notes.indexOf('confirmations_disabled_by_user') > -1);
});

test('required fields are the same core qualification set for every programme level', () => {
  for (const lvl of ['EAP', 'KLP', 'BACHELORS', 'MASTERS', 'PHD']) {
    const req = L.requiredFor(lvl);
    assert.ok(req.indexOf('programme_level') > -1, lvl);
    assert.ok(req.indexOf('last_education') > -1, lvl);
    assert.ok(req.indexOf('dob') > -1, lvl);
    assert.ok(req.indexOf('language') > -1, lvl);
    assert.ok(req.indexOf('name') > -1, lvl);
    assert.ok(req.indexOf('country') < 0, lvl);
    assert.ok(req.indexOf('intake') < 0, lvl);
  }
});

test('ask order groups programme + last education first, then language, name and dob', () => {
  assert.equal(L.ASK_ORDER[0], 'programme_level');
  assert.equal(L.ASK_ORDER[1], 'last_education');
  assert.equal(L.ASK_ORDER[L.ASK_ORDER.length - 1], 'dob');
});

test('storage round-trips through flags and rebuilds from a student row', () => {
  let s = fresh();
  s = L.apply(s, L.parseText("Bachelor's, Computer Science, HSC 2021 4.83/5").candidates, { text: '' }).state;
  const stored = L.load({ lead: s }, null);
  assert.equal(stored.fields.hsc.value.gpa, 4.83);

  const student = L.toStudent({ student_id: 'x' }, s);
  const rebuilt = L.load({}, student);
  assert.equal(rebuilt.fields.programme_level.value, 'BACHELORS');
  assert.equal(rebuilt.fields.hsc.value.year, 2021);
});

test('summary lines mention last education, programme, results and intake without repeating a question', () => {
  let s = fresh();
  s = L.apply(s, L.parseText("I want to do a bachelor's in Computer Science from Bangladesh. I completed HSC in 2021 with 4.83/5 and SSC in 2019 with 4.72/5. IELTS 6.5, March 2027").candidates, { text: '' }).state;
  const lines = L.summaryLines(s);
  assert.ok(lines[0].indexOf('Last completed: HSC') === 0);
  assert.ok(lines.join('\n').indexOf("Bachelor's in Computer Science") > -1);
  assert.ok(lines.join('\n').indexOf('HSC 2021') > -1);
  assert.ok(lines.join('\n').indexOf('March 2027 intake') > -1);
  assert.ok(lines.join('\n').indexOf('?') < 0);
});

test('bare answers are interpreted using the pending field', () => {
  let s = L.empty();
  s = L.apply(s, [{ field: 'last_education', value: 'HSC', source: 'user_typed', confidence: 1 }], {}).state;
  s = L.apply(s, [{ field: 'programme_level', value: 'BACHELORS', source: 'user_typed', confidence: 1 }], {}).state;
  s = L.apply(s, [{ field: 'programme_field', value: 'Computer Science', source: 'user_typed', confidence: 1 }], {}).state;
  s = L.apply(s, [{ field: 'country', value: 'Bangladesh', source: 'user_typed', confidence: 1 }], {}).state;
  s = L.apply(s, [{ field: 'hsc', value: { year: 2021, gpa: null, scale: 5 }, source: 'user_typed', confidence: 1 }], {}).state;
  const pending = L.nextQuestion(s);
  assert.equal(pending.field, 'hsc');
  assert.equal(pending.sub, 'gpa');
  const parsed = L.parsePending('4.5/5', s, pending);
  assert.equal(parsed[0].value.gpa, 4.5);
});

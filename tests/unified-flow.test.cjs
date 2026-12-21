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
const V = EG.voice;
const E = EG.engine;

const NOW = 1700000000000;

function fresh() {
  return L.empty(NOW);
}

function turn(state, text, opts) {
  const o = opts || {};
  return E.runTurn({
    state,
    text,
    kind: o.kind || 'text',
    extraction: o.extraction || { fields: {}, language: o.language || 'en', intent: o.intent || '', corrections: [] },
    jev: o.jev || {},
    isFirst: o.isFirst === true,
    chatId: '8801000000000@c.us',
    now: o.now || NOW
  });
}

function apply(field, value, state) {
  return L.apply(state || fresh(), [{ field, value, source: 'user_typed', confidence: 1 }], {}).state;
}

test('the first bundled prompt asks target program and last completed education together (max 3 items)', () => {
  const p = L.nextPrompt(fresh());
  assert.equal(p.prompt_key, 'edu_snapshot');
  assert.deepEqual(p.fields, ['programme_level', 'last_education']);
  const ask = V.composeAsk(fresh(), p, { language: 'en', seed: 'first' });
  assert.ok(/program/i.test(ask.text) && /education|qualification/i.test(ask.text), ask.text);
  assert.equal((ask.text.match(/\?/g) || []).length, 1, ask.text);
  assert.ok(ask.text.indexOf('{{') < 0, ask.text);
});

test('HSC branch bundles target program + HSC result (max 3 items), then closing details (language, name, dob)', () => {
  let s = apply('last_education', 'HSC');
  let p = L.nextPrompt(s);
  assert.equal(p.prompt_key, 'edu_snapshot');
  assert.deepEqual(p.fields, ['programme_level', 'hsc']);

  s = apply('programme_level', 'BACHELORS', s);
  s = apply('hsc', { year: 2021, gpa: 4.83, scale: 5 }, s);
  p = L.nextPrompt(s);
  assert.equal(p.prompt_key, 'final_details');
  assert.deepEqual(p.fields, ['language', 'name', 'dob']);
  assert.ok(p.fields.indexOf('country') < 0);
  assert.ok(p.fields.indexOf('intake') < 0);
});

test("bachelor's branch bundles target program + degree result, then closing details", () => {
  let s = apply('last_education', 'BACHELORS');
  let p = L.nextPrompt(s);
  assert.equal(p.prompt_key, 'edu_snapshot');
  assert.deepEqual(p.fields, ['programme_level', 'bachelor']);

  s = apply('programme_level', 'MASTERS', s);
  s = apply('bachelor', { year: 2022, gpa: 3.6, scale: 4 }, s);
  p = L.nextPrompt(s);
  assert.equal(p.prompt_key, 'final_details');
  assert.deepEqual(p.fields, ['language', 'name', 'dob']);
});

test('every other completed qualification is routed to counselor review rather than guessed', () => {
  const cases = [
    ['MASTERS', 'PHD', 'ELIGIBLE'],
    ['MASTERS', 'MASTERS', 'COUNSELOR_REVIEW'],
    ['PHD', 'PHD', 'COUNSELOR_REVIEW'],
    ['SSC', 'EAP', 'ELIGIBLE'],
    ['SSC', 'BACHELORS', 'COUNSELOR_REVIEW'],
    ['DIPLOMA', 'BACHELORS', 'ELIGIBLE'],
    ['DIPLOMA', 'MASTERS', 'COUNSELOR_REVIEW'],
    ['OTHER', 'BACHELORS', 'COUNSELOR_REVIEW']
  ];
  for (const [last, level, expected] of cases) {
    let s = apply('last_education', last);
    s = apply('programme_level', level, s);
    assert.equal(L.eligibilityFor(s), expected, `${last} -> ${level}`);
  }
});

test('the allowed level list follows the last completed education', () => {
  assert.deepEqual(L.allowedLevels(apply('last_education', 'HSC')), ['BACHELORS', 'EAP', 'KLP']);
  assert.deepEqual(L.allowedLevels(apply('last_education', 'BACHELORS')), ['MASTERS', 'PHD']);
  assert.deepEqual(L.allowedLevels(apply('last_education', 'MASTERS')), ['PHD']);
  assert.deepEqual(L.allowedLevels(apply('last_education', 'PHD')), []);
  assert.deepEqual(L.allowedLevels(apply('last_education', 'SSC')), ['EAP', 'KLP']);
});

test('volunteered subject/country facts never block the core qualification intake', () => {
  let s = apply('programme_level', 'BACHELORS');
  s = apply('last_education', 'HSC', s);
  s = apply('hsc', { year: 2021, gpa: 4.83, scale: 5 }, s);
  s = apply('programme_field', 'Computer Science', s);
  s = apply('country', 'Bangladesh', s);
  s = apply('dob', '2004-05-12', s);
  s = apply('language', { test: 'IELTS', score: 6.5, cefr: '' }, s);
  s = apply('name', 'Shoaib Ahmed', s);
  assert.equal(L.isComplete(s), true);
  assert.equal(L.nextPrompt(s), null);
});

test('HSC branch completes end to end without subject, country or intake', () => {
  let s = L.empty();
  let out = turn(s, "I want Bachelor's, completed HSC in 2021 with GPA 4.83/5", { isFirst: true });
  assert.equal(out.action, 'warmup');
  assert.equal(out.state.fields.last_education.value, 'HSC');
  assert.equal(out.state.fields.programme_level.value, 'BACHELORS');
  s = out.state;

  out = turn(s, 'DOB 12 May 2004');
  assert.equal(out.reply.prompt_key, 'final_details');
  s = out.state;

  out = turn(s, 'No IELTS');
  assert.equal(out.reply.prompt_key, 'final_details');
  s = out.state;

  out = turn(s, 'my name is Shoaib Ahmed');
  assert.equal(out.action, 'final');
  assert.equal(out.state.summary_sent, true);
  assert.equal(L.lastEducationOf(out.state), 'HSC');
  assert.ok(out.state.fields.dob && out.state.fields.language && out.state.fields.name);
  assert.ok(out.reply.text.indexOf('•') > -1);
});

test("bachelor's branch completes end to end with the degree result", () => {
  let s = L.empty();
  let out = turn(s, "I want Master's and completed my bachelor's in 2022 with CGPA 3.6/4", { isFirst: true });
  assert.equal(out.action, 'warmup');
  assert.equal(L.lastEducationOf(out.state), 'BACHELORS');
  assert.equal(out.state.fields.programme_level.value, 'MASTERS');
  s = out.state;

  out = turn(s, 'DOB 12 May 2000, IELTS 6.5, name is Rahim Uddin');
  assert.equal(out.action, 'final');
  assert.equal(out.state.fields.bachelor.value.gpa, 3.6);
  assert.equal(out.reply.isSummary, true);
});

test('the student row carries the branch, eligibility and per-level passing years', () => {
  let s = apply('last_education', 'HSC');
  s = apply('hsc', { year: 2021, gpa: 4.83, scale: 5 }, s);
  s = apply('ssc', { year: 2019, gpa: 4.72, scale: 5 }, s);
  s = apply('programme_level', 'BACHELORS', s);
  s = apply('programme_field', 'Computer Science', s);
  s = apply('country', 'Bangladesh', s);
  s = apply('dob', '2004-05-12', s);
  s = apply('language', { test: 'IELTS', score: 6.5, cefr: '' }, s);
  s = apply('intake', '2027-03', s);
  s = apply('name', 'Shoaib Ahmed', s);

  const student = L.toStudent({ student_id: 'x' }, s);
  assert.equal(student.last_education, 'HSC');
  assert.equal(student.education_branch, 'UNDERGRAD');
  assert.equal(student.program_eligibility, 'ELIGIBLE');
  assert.equal(student.programme_field, 'Computer Science');
  assert.equal(student.hsc_year, 2021);
  assert.equal(student.hsc_gpa, 4.83);
  assert.equal(student.hsc_scale, 5);
  assert.equal(student.ssc_year, 2019);
  assert.equal(student.graduation_year, 2021);
  assert.ok(student.study_gap_years >= 0);
});

test('five pre-written variants exist per unified prompt and language, with no unresolved slots', () => {
  for (const key of Object.keys(V.PROMPT_Q)) {
    for (const lang of ['en', 'bn', 'banglish']) {
      assert.equal(V.PROMPT_Q[key][lang].length, 5, `${key}/${lang}`);
    }
  }
  const state = fresh();
  const p = L.nextPrompt(state);
  for (const lang of ['en', 'bn', 'banglish']) {
    for (let i = 0; i < 5; i++) {
      const ask = V.composeAsk(state, p, { language: lang, seed: 'v' + i });
      assert.ok(ask.text.indexOf('{{') < 0, ask.text);
      assert.equal((ask.text.match(/\?/g) || []).length, 1, ask.text);
    }
  }
});

test('question wording is selected from the editable prompt rows, least used first', () => {
  const state = L.empty();
  const prompt = L.nextPrompt(state);
  const rows = [
    { template_id: 'qp_a', category: 'question_prompt', prompt_key: 'edu_snapshot', language: 'en', active: true, use_count: 0, last_used_ms: 0, body: 'From the table: {{edu}}?' },
    { template_id: 'qp_b', category: 'question_prompt', prompt_key: 'edu_snapshot', language: 'en', active: true, use_count: 0, last_used_ms: 0, body: 'Another table line: {{edu}}?' }
  ];
  const first = V.composeAsk(state, prompt, { language: 'en', seed: 'x', templates: rows });
  assert.ok(['qp_a', 'qp_b'].includes(first.template_id));
  assert.ok(/from the table|another table line/i.test(first.text), first.text);
  assert.ok(first.text.indexOf('{{') < 0, first.text);

  rows[0].use_count = 9;
  rows[1].use_count = 0;
  const second = V.composeAsk(state, prompt, { language: 'en', seed: 'x', templates: rows });
  assert.equal(second.template_id, 'qp_b');
  assert.ok(/another table line/i.test(second.text), second.text);
});

test('the selected prompt id is remembered so the same user does not repeat it', () => {
  const state = L.empty();
  const prompt = L.nextPrompt(state);
  const rows = [
    { template_id: 'qp_a', category: 'question_prompt', prompt_key: 'edu_snapshot', language: 'en', active: true, use_count: 0, last_used_ms: 0, body: 'A: {{edu}}?' },
    { template_id: 'qp_b', category: 'question_prompt', prompt_key: 'edu_snapshot', language: 'en', active: true, use_count: 0, last_used_ms: 0, body: 'B: {{edu}}?' }
  ];
  const first = V.composeAsk(state, prompt, { language: 'en', seed: 'x', templates: rows });
  state.last_prompt_template_id = first.template_id;
  const second = V.composeAsk(state, prompt, { language: 'en', seed: 'x', templates: rows });
  assert.notEqual(second.template_id, first.template_id);
});

test('an affirmation is not reused until at least four others have been used', () => {
  let state = fresh();
  const used = [];
  for (let i = 0; i < 24; i++) {
    const a = V.pickAffirmation(state, 'en', 'aff' + i);
    assert.ok(state.last_affirmations.indexOf(a) < 0, `repeated ${a}`);
    used.push(a);
    state.last_affirmations = [a].concat(state.last_affirmations || []).slice(0, V.AFFIRMATION_WINDOW);
  }
  assert.ok(new Set(used).size >= 8);
});

test('the engine records the chosen affirmation so the next turn can rotate it', () => {
  const out = turn(L.empty(), 'I completed HSC in 2021 with 4.83/5', { isFirst: true });
  if (out.reply.affirmation) {
    assert.ok(out.state.last_affirmations.indexOf(out.reply.affirmation) > -1);
  }
  assert.ok(Array.isArray(out.state.last_affirmations));
});

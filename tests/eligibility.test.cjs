const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/profile.cjs');
const E = require('../lib/eligibility.cjs');

const NOW = Date.parse('2026-11-23T00:00:00Z');

function student(overrides) {
  return Object.assign({
    student_id: 's1',
    target_program: 'BACHELOR',
    target_intake: '2027-03',
    target_universities: [],
    gpa: 4.5,
    gpa_scale: 5,
    english_test: 'IELTS',
    english_score: 6.5,
    backlogs: 0,
    age: 20,
    profile_json: '{}'
  }, overrides || {});
}

const PROGRAM = { program_id: 'BACHELOR', name: "Bachelor's", min_age: 17, max_age: null };

function req(overrides) {
  return Object.assign({
    requirement_id: 'r1',
    university_id: '*',
    university_name: 'Baseline',
    program_id: 'BACHELOR',
    intake: '*',
    gpa_min: 3.0,
    gpa_scale: 4,
    language_test: 'IELTS',
    language_min: 6.0,
    korean_required: false,
    backlogs_max: 2,
    active: true
  }, overrides || {});
}

test('no configured requirement means Insufficient Information, never Eligible', () => {
  const out = E.evaluate({ student: student(), program: PROGRAM, requirements: [], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('no_configured_requirements'));
});

test('a fully matching profile is Eligible', () => {
  const out = E.evaluate({ student: student(), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
});

test('GPA below the published minimum is Not Eligible', () => {
  const out = E.evaluate({ student: student({ gpa: 2.5, gpa_scale: 4 }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('gpa_below'));
});

test('GPA without a scale is Insufficient Information, not a fail', () => {
  const out = E.evaluate({ student: student({ gpa_scale: null }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('gpa_scale_missing'));
});

test('missing English score is Insufficient Information', () => {
  const out = E.evaluate({ student: student({ english_score: null }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('language_score_missing'));
});

test('empty requirement fields are skipped, never treated as zero', () => {
  const r = req({ backlogs_max: null, language_test: '', language_min: null, gpa_min: null, gpa_scale: null });
  const out = E.evaluate({ student: student({ gpa: null, gpa_scale: null, english_score: null, backlogs: null }), program: PROGRAM, requirements: [r], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
});

test('a configuration error in a required threshold yields Insufficient Information', () => {
  const out = E.evaluate({ student: student(), program: PROGRAM, requirements: [req({ gpa_scale: null })], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('gpa_config'));
});

test('an expired deadline makes the intake Not Eligible', () => {
  const out = E.evaluate({ student: student(), program: PROGRAM, requirements: [req({ deadline: '2026-10-01' })], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('deadline_passed'));
});

test('a specific university overrides the programme baseline', () => {
  const specific = req({ requirement_id: 'r2', university_id: 'SNU', university_name: 'Seoul National University', gpa_min: 3.8 });
  const out = E.evaluate({ student: student({ target_universities: ['SNU'] }), program: PROGRAM, requirements: [req(), specific], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.equal(out.best.university_id, 'SNU');
});

test('one eligible university is enough for an overall Eligible result', () => {
  const specific = req({ requirement_id: 'r2', university_id: 'SNU', university_name: 'Seoul National University', gpa_min: 3.8 });
  const out = E.evaluate({ student: student({ target_universities: ['*', 'SNU'] }), program: PROGRAM, requirements: [req(), specific], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
  assert.equal(out.universities.length, 2);
});

test('an unknown intake is Insufficient Information, not Not Eligible', () => {
  const out = E.evaluate({ student: student({ target_intake: '2028-03' }), program: PROGRAM, requirements: [req({ intake: '2027-03' })], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('no_requirements_for_intake'));
});

test('extra criteria are evaluated from editable JSON', () => {
  const extra = JSON.stringify([{ key: 'portfolio_url', op: 'exists', mandatory: true, label: 'Portfolio' }]);
  const out = E.evaluate({ student: student({ profile_json: '{}' }), program: PROGRAM, requirements: [req({ portfolio_required: false, extra_criteria_json: extra })], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('extra_portfolio_url'));
});

test('an inactive programme is Not Eligible', () => {
  const out = E.evaluate({ student: student(), program: Object.assign({}, PROGRAM, { active: false }), requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('program_inactive'));
});

test('optional missing data yields Potentially Eligible', () => {
  const extra = JSON.stringify([{ key: 'portfolio_url', op: 'exists', mandatory: false, label: 'Portfolio' }]);
  const out = E.evaluate({ student: student(), program: PROGRAM, requirements: [req({ extra_criteria_json: extra })], nowMs: NOW });
  assert.equal(out.category, 'Potentially Eligible');
});

// ---------------------------------------------------------------------------
// Phase 1: sheet criteria the old engine dropped
// ---------------------------------------------------------------------------
test('birth_year_min fails a student born before the published limit', () => {
  const out = E.evaluate({ student: student({ date_of_birth: '1995-05-01' }), program: PROGRAM, requirements: [req({ birth_year_min: 1996 })], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('birth_year_below'));
});

test('birth_year_min passes a student born in the limit year or later', () => {
  const out = E.evaluate({ student: student({ date_of_birth: '1996-05-01' }), program: PROGRAM, requirements: [req({ birth_year_min: 1996 })], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
});

test('birth_year_min with no date of birth is Insufficient Information', () => {
  const out = E.evaluate({ student: student({ date_of_birth: null }), program: PROGRAM, requirements: [req({ birth_year_min: 1996 })], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('birth_year_missing'));
});

// ---------------------------------------------------------------------------
// Global 30-year lead cap
// ---------------------------------------------------------------------------
test('a lead aged exactly 30 passes the global cap', () => {
  const out = E.evaluate({ student: student({ date_of_birth: '1996-11-23' }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
  assert.deepEqual(out.age_gate, { limit: 30, age: 30, over: false });
});

test('a lead older than 30 is Not Eligible and is marked age_above', () => {
  const out = E.evaluate({ student: student({ date_of_birth: '1995-11-23' }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('age_above'));
  assert.deepEqual(out.age_gate, { limit: 30, age: 31, over: true });
});

test('date of birth overrides a stale age column for the cap', () => {
  const out = E.evaluate({ student: student({ age: 20, date_of_birth: '1990-01-01' }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('age_above'));
});

test('a programme max_age above 30 cannot raise the global cap', () => {
  const program = Object.assign({}, PROGRAM, { max_age: 35 });
  const out = E.evaluate({ student: student({ date_of_birth: '1990-01-01' }), program, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Not Eligible');
  assert.ok(out.reasons.includes('age_above'));
});

test('a missing date of birth and age is Insufficient Information, never a pass', () => {
  const out = E.evaluate({ student: student({ age: null, date_of_birth: null }), program: PROGRAM, requirements: [req()], nowMs: NOW });
  assert.equal(out.category, 'Insufficient Information');
  assert.ok(out.reasons.includes('age_missing'));
});

test('TOEFL is compared against toefl_min, never converted to IELTS', () => {
  const r = req({ language_test: '', language_min: null, toefl_min: 79 });
  const pass = E.evaluate({ student: student({ english_test: 'TOEFL', english_score: 80 }), program: PROGRAM, requirements: [r], nowMs: NOW });
  assert.equal(pass.category, 'Eligible');
  const fail = E.evaluate({ student: student({ english_test: 'TOEFL', english_score: 70 }), program: PROGRAM, requirements: [r], nowMs: NOW });
  assert.equal(fail.category, 'Not Eligible');
  assert.ok(fail.reasons.includes('language_below'));
});

test('a row that accepts IELTS and TOEFL uses the student own test', () => {
  const r = req({ language_test: 'IELTS', language_min: 6.0, toefl_min: 79 });
  const out = E.evaluate({ student: student({ english_test: 'TOEFL', english_score: 80 }), program: PROGRAM, requirements: [r], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
});

test('MOI acceptance covers a missing English test', () => {
  const r = req({ language_test: 'IELTS', language_min: 6.0, moi_accepted: true });
  const out = E.evaluate({ student: student({ english_test: 'none', english_score: null }), program: PROGRAM, requirements: [r], nowMs: NOW });
  assert.equal(out.category, 'Eligible');
});

test('deadline_dates fails only when every published round has passed', () => {
  const allPast = req({ deadline: '', deadline_dates: JSON.stringify(['2026-10-01', '2026-11-01']) });
  const fail = E.evaluate({ student: student(), program: PROGRAM, requirements: [allPast], nowMs: NOW });
  assert.equal(fail.category, 'Not Eligible');
  assert.ok(fail.reasons.includes('deadline_passed'));

  const someFuture = req({ deadline: '', deadline_dates: JSON.stringify(['2026-10-01', '2026-12-01']) });
  const pass = E.evaluate({ student: student(), program: PROGRAM, requirements: [someFuture], nowMs: NOW });
  assert.equal(pass.category, 'Eligible');
  assert.ok(pass.universities[0].criteria.some((x) => x.code === 'deadline_ok' && /2026-12-01/.test(x.detail)));
});

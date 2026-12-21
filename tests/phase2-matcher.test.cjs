// ============================================================================
//  Phase 2 — deterministic shortlist + KRW/BDT estimator (lib/matcher.cjs).
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
const M = require('../lib/matcher.cjs');

const NOW = Date.parse('2026-11-30T00:00:00Z');

function uni(key, name, track, tuition, extra) {
  return Object.assign({
    university_row_id: 'MASTERS-' + key,
    university_key: key,
    university_name: name,
    degree_track: track || 'MASTER',
    tuition_json: JSON.stringify(tuition || []),
    active: true
  }, extra || {});
}

function req(key, extra) {
  return Object.assign({
    requirement_id: 'SHEET-' + key,
    university_id: key,
    program_id: 'MASTER',
    gpa_min: 2.75,
    gpa_scale: 4,
    language_test: 'IELTS',
    language_min: 6.0,
    deadline: '2026-12-31',
    deadline_dates: JSON.stringify(['2026-12-31']),
    active: true
  }, extra || {});
}

const STUDENT = {
  target_program: 'MASTER',
  programme_field: 'Computer Science',
  gpa: 3.4,
  gpa_scale: 4,
  english_test: 'IELTS',
  english_score: 6.5,
  budget_usd: 9000
};

test('cost comes only from fees the sheet published', () => {
  const u = uni('A', 'Alpha', 'MASTER', [{ major: 'CS', krw: 3800000, bdt: 316716.78 }]);
  const c = M.estimateCost(u);
  assert.equal(c.known, true);
  assert.equal(c.krw_min, 3800000);
  assert.equal(c.bdt_min, 316716.78);
  assert.equal(c.usd_min, null, 'no exchange rate is invented');
});

test('an explicit fx rate is applied, never assumed', () => {
  const u = uni('A', 'Alpha', 'MASTER', [{ major: 'CS', krw: 1000000 }]);
  const c = M.estimateCost(u, { bdtPerKrw: 8.3, usdPerKrw: 0.00072 });
  assert.equal(c.bdt_min, 8300000);
  assert.equal(c.usd_min, 720);
  assert.equal(M.estimateCost(u).bdt_min, null);
});

test('a missing fee stays missing and is not rendered as zero', () => {
  const u = uni('A', 'Alpha', 'MASTER', []);
  const c = M.estimateCost(u);
  assert.equal(c.known, false);
  assert.equal(c.bdt_min, null);
  assert.equal(M.describe([{ university_name: 'Alpha', tuition: c }]), 'Alpha');
});

test('programme filter drops unrelated tracks', () => {
  const universities = [
    uni('A', 'Alpha', 'MASTER'),
    uni('B', 'Beta', 'BACHELOR')
  ];
  const out = M.shortlist({ student: STUDENT, universities, requirements: [req('A')], nowMs: NOW });
  assert.equal(out.length, 1);
  assert.equal(out[0].university_key, 'A');
});

test('field and GPA fit outrank a weak match, deterministically', () => {
  const universities = [
    uni('A', 'Alpha', 'MASTER', [{ major: 'Business', krw: 1 }]),
    uni('B', 'Beta', 'MASTER', [{ major: 'Computer Science', krw: 1 }])
  ];
  const out = M.shortlist({
    student: STUDENT,
    universities,
    requirements: [req('A'), req('B')],
    nowMs: NOW
  });
  assert.equal(out[0].university_key, 'B');
  assert.ok(out[0].reasons.includes('field_match'));
  // Stable against input order.
  const reversed = M.shortlist({
    student: STUDENT,
    universities: universities.slice().reverse(),
    requirements: [req('A'), req('B')],
    nowMs: NOW
  });
  assert.equal(reversed[0].university_key, 'B');
});

test('GPA below the published minimum is penalised, not hidden', () => {
  const out = M.shortlist({
    student: Object.assign({}, STUDENT, { gpa: 2.0 }),
    universities: [uni('A', 'Alpha', 'MASTER')],
    requirements: [req('A', { gpa_min: 3.0 })],
    nowMs: NOW
  });
  assert.ok(out[0].reasons.includes('gpa_below'));
  const good = M.shortlist({
    student: STUDENT,
    universities: [uni('A', 'Alpha', 'MASTER')],
    requirements: [req('A', { gpa_min: 3.0 })],
    nowMs: NOW
  });
  assert.ok(out[0].score < good[0].score, 'below-minimum GPA ranks lower');
});

test('a passed deadline lowers the rank and an open one raises it', () => {
  const u = uni('A', 'Alpha', 'MASTER');
  const open = M.shortlist({ student: STUDENT, universities: [u], requirements: [req('A', { deadline: '2026-12-31', deadline_dates: '["2026-12-31"]' })], nowMs: NOW });
  const past = M.shortlist({ student: STUDENT, universities: [u], requirements: [req('A', { deadline: '2026-01-01', deadline_dates: '["2026-01-01"]' })], nowMs: NOW });
  assert.ok(open[0].score > past[0].score);
  assert.ok(past[0].reasons.includes('deadline_passed'));
});

test('describe quotes BDT when the sheet has it and KRW otherwise', () => {
  const picks = [
    { university_name: 'Alpha', tuition: { bdt_min: 300000, bdt_max: 400000 } },
    { university_name: 'Beta', tuition: { krw_min: 3800000, krw_max: 3800000 } },
    { university_name: 'Gamma', tuition: {} }
  ];
  const text = M.describe(picks, 'en');
  assert.match(text, /Alpha \(BDT 300,000–400,000\)/);
  assert.match(text, /Beta \(KRW 3,800,000\)/);
  assert.match(text, /Gamma/);
  assert.doesNotMatch(text, /undefined|NaN|BDT 0/);
});

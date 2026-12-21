const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
const P = require('../lib/profile.cjs');

test('detectProgram understands English and Banglish synonyms', () => {
  assert.equal(P.detectProgram('I want to do a bachelor in Korea'), 'BACHELOR');
  assert.equal(P.detectProgram('amar masters korte chai'), 'MASTER');
  assert.equal(P.detectProgram('PhD in computer science'), 'PHD');
  assert.equal(P.detectProgram('Korean language course'), 'KLP');
  assert.equal(P.detectProgram('academic English programme'), 'EAP');
  assert.equal(P.detectProgram('I love Korea'), '');
});

test('detectIntake normalises month, season and ISO forms', () => {
  assert.equal(P.detectIntake('March 2027'), '2027-03');
  assert.equal(P.detectIntake('fall 2026'), '2026-09');
  assert.equal(P.detectIntake('spring intake 2027'), '2027-03');
  assert.equal(P.detectIntake('2027-09'), '2027-09');
  assert.equal(P.detectIntake('next year'), '');
});

test('inferLanguage distinguishes Bengali, Banglish and English', () => {
  assert.equal(P.inferLanguage('আমি কোরিয়ায় পড়তে চাই'), 'bn');
  assert.equal(P.inferLanguage('ami koreay porte chai'), 'banglish');
  assert.equal(P.inferLanguage('I want to study in Korea'), 'en');
});

test('GPA normalisation is linear and never guesses a scale', () => {
  assert.deepEqual(P.normalizeGpa(4.5, 5).normalized, 3.6);
  assert.equal(P.normalizeGpa(85, 100).normalized, 3.4);
  assert.equal(P.normalizeGpa(3.5, null).needsScale, true);
  assert.equal(P.normalizeGpa(3.5, null).normalized, null);
  assert.equal(P.normalizeGpa(6, 5).valid, false);
});

test('validateField rejects impossible values and normalises good ones', () => {
  assert.equal(P.validateField('gpa', 4.5).ok, true);
  assert.equal(P.validateField('gpa', 101).ok, false);
  assert.equal(P.validateField('graduation_year', 1800).ok, false);
  assert.equal(P.validateField('english_score', 9.5, { english_test: 'IELTS' }).ok, false);
  assert.equal(P.validateField('english_score', 6.5, { english_test: 'IELTS' }).ok, true);
  assert.equal(P.validateField('target_intake', 'March 2027').value, '2027-03');
  assert.equal(P.validateField('phone', 'abc').ok, false);
});

test('application fills blanks, never silently overwrites, and records conflicts', () => {
  const student = P.defaultStudent('chat1', 1000);
  const first = P.applyExtraction(student, {
    fields: {
      full_name: { value: 'Rahim Uddin', confidence: 0.95, evidence: 'my name is Rahim' },
      gpa: { value: 4.5, confidence: 0.9, evidence: 'GPA 4.5' },
      gpa_scale: { value: 5, confidence: 0.9, evidence: 'out of 5' }
    }
  });
  assert.equal(first.student.full_name, 'Rahim Uddin');
  assert.equal(first.student.gpa, 4.5);
  assert.equal(first.student.gpa_normalized, 3.6);

  const second = P.applyExtraction(first.student, {
    fields: { gpa: { value: 3.8, confidence: 0.9, evidence: 'actually 3.8' } }
  });
  assert.equal(second.student.gpa, 4.5);
  assert.equal(second.conflicts.length, 1);

  const corrected = P.applyExtraction(first.student, {
    fields: { gpa: { value: 3.8, confidence: 0.95, evidence: 'correction' } },
    corrections: [{ field: 'gpa', old_value: 4.5, new_value: 3.8 }]
  });
  assert.equal(corrected.student.gpa, 3.8);
});

test('low-confidence values are queued for confirmation, not written', () => {
  const student = P.defaultStudent('chat1', 1000);
  const out = P.applyExtraction(student, {
    fields: { gpa: { value: 3.5, confidence: 0.4, evidence: 'maybe' } }
  });
  assert.equal(out.student.gpa, null);
  assert.equal(out.pending.length, 1);
});

test('missingFields follows the programme plan and does not re-ask known data', () => {
  const s = P.defaultStudent('chat1', 1000);
  s.target_program = 'BACHELOR';
  s.full_name = 'Rahim';
  s.nationality = 'Bangladesh';
  s.highest_education = 'HSC';
  s.graduation_year = 2025;
  s.gpa = 4.5;
  s.gpa_scale = 5;
  s.english_test = 'IELTS';
  s.english_score = 6.5;
  s.target_intake = '2027-03';
  s.date_of_birth = '2007-01-01';
  assert.deepEqual(P.missingFields(s, 'BACHELOR'), []);
  assert.equal(P.isReadyForEvaluation(s, 'BACHELOR'), true);
});

test('serialize/deserialize round-trips profile_json extras and JSON columns', () => {
  const s = P.defaultStudent('chat1', 1000);
  s.full_name = 'Rahim';
  s.work_years = 3;
  s.target_universities = ['Seoul National University'];
  s.documents_status = { passport: true };
  const row = P.serializeStudent(s);
  assert.equal(typeof row.profile_json, 'string');
  assert.equal(typeof row.target_universities, 'string');
  const back = P.deserializeStudent(row);
  assert.equal(back.full_name, 'Rahim');
  assert.equal(back.work_years, 3);
  assert.deepEqual(back.target_universities, ['Seoul National University']);
  assert.equal(back.documents_status.passport, true);
});

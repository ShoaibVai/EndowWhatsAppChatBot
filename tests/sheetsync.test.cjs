// ============================================================================
//  Unit tests for lib/sheetsync.cjs — Google Sheet parsing for EG · 11
//  Run: node --test tests/sheetsync.test.cjs
//  Fixtures are real CSV exports of the Endow sheet (2026-11-29 snapshot).
// ============================================================================
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const EG = require('../lib/sheetsync.cjs');

const FIX = path.join(__dirname, 'fixtures', 'sheets');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');

const OPTS = { nowIso: '2026-11-29T06:00:00.000Z', sourceUrl: 'https://docs.google.com/spreadsheets/d/test/edit' };

function syncFixtures() {
  return EG.syncAll(
    { klpEap: read('klp_eap.csv'), bachelors: read('bachelors.csv'), masters: read('masters.csv') },
    OPTS
  );
}

const find = (rows, tab, namePart) =>
  rows.find((r) => r.sheet_tab === tab && r.university_name.toLowerCase().indexOf(namePart.toLowerCase()) > -1);

// ---------------------------------------------------------------------------
test('csv parser handles quoted commas, newlines and escaped quotes', () => {
  const grid = EG.parseCsv('a,"b,1","line1\nline2","say ""hi"""', );
  assert.deepStrictEqual(grid[0], ['a', 'b,1', 'line1\nline2', 'say "hi"']);
});

test('csv parser keeps trailing empty cells', () => {
  const grid = EG.parseCsv('a,b,,,\n1,2,,,\n');
  assert.strictEqual(grid[0].length, 5);
  assert.strictEqual(grid[1][4], '');
});

// ---------------------------------------------------------------------------
test('syncAll parses every tab with the expected row counts', () => {
  const { rows, problems } = syncFixtures();
  assert.deepStrictEqual(problems, []);
  assert.strictEqual(rows.filter((r) => r.sheet_tab === 'MASTERS').length, 17);
  assert.strictEqual(rows.filter((r) => r.sheet_tab === 'BACHELORS').length, 12);
  assert.strictEqual(rows.filter((r) => r.sheet_tab === 'KLP_EAP').length, 17);
  // trailing numbered empty rows are skipped
  assert.ok(!rows.some((r) => !r.university_name));
});

test('every row carries ids, slug key, source and sync stamp', () => {
  const { rows } = syncFixtures();
  for (const r of rows) {
    assert.ok(r.university_row_id.startsWith(r.sheet_tab + '-'), 'row id ' + r.university_row_id);
    assert.ok(r.university_key.length > 1, 'key for ' + r.university_name);
    assert.strictEqual(r.synced_at, OPTS.nowIso);
    assert.strictEqual(r.source_url, OPTS.sourceUrl);
    assert.strictEqual(r.active, true);
  }
});

// ---------------------------------------------------------------------------
test('masters: Chungbuk GPA 2.75 (4-scale default), IELTS 5.5, degree MASTER', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Chungbuk');
  assert.strictEqual(r.gpa_min_4, 2.75);
  assert.strictEqual(r.gpa_min_5, null);
  assert.strictEqual(r.language_test, 'IELTS');
  assert.strictEqual(r.language_min, 5.5);
  assert.strictEqual(r.degree_track, 'MASTER');
  assert.strictEqual(r.birth_year_min, 1996);
  assert.strictEqual(r.moi_accepted, false);
});

test('masters: Hanseo dual facts — MOI accepted, 5.5 conditional, lakh tuition', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Hanseo');
  assert.strictEqual(r.moi_accepted, true);
  assert.strictEqual(r.language_min, 5.5);
  assert.strictEqual(r.gpa_min_4, 3);
  const tuition = JSON.parse(r.tuition_json);
  assert.strictEqual(tuition.length, 2);
  assert.strictEqual(tuition[0].major, 'Public Administration');
  assert.strictEqual(tuition[0].krw, 3800000); // '38,00,000' lakh grouping
  assert.strictEqual(Math.round(tuition[0].bdt), 316717);
  assert.strictEqual(tuition[1].krw, 3600000);
  assert.strictEqual(r.fee_application, '50000.0');
});

test('masters: Kyungsung PhD combo, age limit raw preserved', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Kyungsung');
  assert.strictEqual(r.degree_track, 'MASTER+PHD');
  assert.strictEqual(r.birth_year_min, 1996);
  assert.strictEqual(r.language_min, 5.5);
  // TOEFL 59 lives in the scholarship text, not the English column — raw kept
  assert.ok(/TOEFL 59/.test(r.scholarship_raw));
});

test('masters: Gachon deadline parsed with year, youngest row parsed', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Gachon');
  const dates = JSON.parse(r.deadline_dates);
  assert.deepStrictEqual(dates, ['2026-10-07', '2026-10-14', '2026-10-15', '2026-11-11']);
  assert.strictEqual(r.birth_year_min, 1996);
});

test('masters: Eulji yearless deadline is ignored, never guessed', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Eulji');
  assert.strictEqual(r.deadline_raw, '19 October - 30 October');
  assert.strictEqual(r.deadline_dates, '');
});

test('masters: BUFS typo "IETLTS 5.5" and TOEFL 59 still parsed, MOI flag kept', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'BUFS');
  assert.strictEqual(r.language_min, 5.5);
  assert.strictEqual(r.toefl_min, 59);
  assert.strictEqual(r.moi_accepted, true);
});

test('masters: Tongmyong TOEFL iBT 80 extracted beside IELTS 5.5', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Tongmyong');
  assert.strictEqual(r.language_min, 5.5);
  assert.strictEqual(r.toefl_min, 80);
});

test('masters: Sejong emoji majors are cleaned into a list', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Sejong');
  const tuition = JSON.parse(r.tuition_json);
  assert.strictEqual(tuition.length, 5);
  assert.ok(tuition.some((m) => m.major === 'Global MBA'));
  assert.strictEqual(tuition[0].krw, null);
});

test('masters: Ajou lakh-BDT tuition without KRW figure', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'MASTERS', 'Ajou');
  const tuition = JSON.parse(r.tuition_json);
  const aiIt = tuition.find((m) => /AI & IT/.test(m.major));
  assert.strictEqual(aiIt.krw, null);
  assert.strictEqual(aiIt.bdt, 350000);
});

// ---------------------------------------------------------------------------
test('bachelors: dual-scale GPA "3.80 out of 5 | 3 out of 4" captured on both', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'BACHELORS', 'Chungbuk');
  assert.strictEqual(r.gpa_min_5, 3.8);
  assert.strictEqual(r.gpa_min_4, 3);
  assert.strictEqual(r.degree_track, 'BACHELOR');
});

test('bachelors: BIST TOPIK 2 becomes the language criterion', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'BACHELORS', 'BIST');
  assert.strictEqual(r.language_test, 'TOPIK');
  assert.strictEqual(r.topik_min, 2);
  assert.strictEqual(r.language_min, null);
});

test('bachelors: Silla "--" language means no criterion, MOI not claimed', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'BACHELORS', 'Silla');
  assert.strictEqual(r.language_test, '');
  assert.strictEqual(r.language_min, null);
  assert.strictEqual(r.moi_accepted, false);
  assert.strictEqual(r.gpa_min_5, 3.5);
  assert.strictEqual(r.gpa_min_4, 2.75);
});

test('bachelors: Kyungsung multi-round deadline parsed', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'BACHELORS', 'Kyungsung');
  const dates = JSON.parse(r.deadline_dates);
  assert.strictEqual(dates[0], '2026-09-11');
  assert.ok(dates.indexOf('2026-10-12') > -1);
  assert.ok(dates.indexOf('2026-11-16') > -1);
});

// ---------------------------------------------------------------------------
test('klp_eap: Hanseo EAP row — visa, DOB 2006, dual-scale GPA', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'KLP_EAP', 'Hanseo');
  assert.strictEqual(r.degree_track, 'EAP');
  assert.strictEqual(r.visa_type, 'D-4-7');
  assert.strictEqual(r.birth_year_min, 2006);
  assert.strictEqual(r.gpa_min_5, 4);
  assert.strictEqual(r.gpa_min_4, 3);
  assert.strictEqual(r.moi_accepted, true);
  assert.ok(r.language_tuition.indexOf('52,00,000') > -1);
});

test('klp_eap: BUFS KLP row is tracked as KLP track', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'KLP_EAP', 'BUFS');
  assert.strictEqual(r.degree_track, 'KLP');
  assert.strictEqual(r.gpa_min_5, 4.0); // bare number, tab default scale 5
});

test('klp_eap: JEI "No Minimum" GPA means no criterion', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'KLP_EAP', 'JEI');
  assert.strictEqual(r.gpa_min_5, null);
  assert.strictEqual(r.gpa_min_4, null);
});

test('klp_eap: suffixes are stripped from the slug key', () => {
  const { rows } = syncFixtures();
  const chungwoon = find(rows, 'KLP_EAP', 'Chungwoon');
  assert.strictEqual(chungwoon.university_key, 'CHUNGWOONUNIVERSITY');
  const konyang = find(rows, 'BACHELORS', 'KONYANG');
  assert.strictEqual(konyang.university_key, 'KONYANGUNIVERSITY');
  const sejong = find(rows, 'MASTERS', 'Sejong');
  assert.strictEqual(sejong.university_key, 'SEJONGUNIVERSITY');
});

test('klp_eap: Korea University free-text GPA "Refer to Notes" → no criterion', () => {
  const { rows } = syncFixtures();
  const r = find(rows, 'KLP_EAP', 'Korea University');
  assert.strictEqual(r.gpa_min_5, null);
  assert.strictEqual(r.gpa_min_4, null);
  assert.strictEqual(r.language_test, '');
});

// ---------------------------------------------------------------------------
test('syncAll reports a problem when a tab comes back empty', () => {
  const res = EG.syncAll({ klpEap: '', bachelors: read('bachelors.csv'), masters: '' }, OPTS);
  assert.deepStrictEqual(res.problems, ['KLP_EAP', 'MASTERS']);
  assert.strictEqual(res.rows.every((r) => r.sheet_tab === 'BACHELORS'), true);
});

test('syncAll throws-through a renamed header (0 rows for that tab)', () => {
  const broken = read('masters.csv').replace(/University/g, 'College');
  const res = EG.syncAll({ klpEap: read('klp_eap.csv'), bachelors: read('bachelors.csv'), masters: broken }, OPTS);
  assert.ok(res.problems.indexOf('MASTERS') > -1);
});

// ---------------------------------------------------------------------------
test('deriveRequirement: Chungbuk masters → active IELTS 5.5 + GPA 2.75/4', () => {
  const { rows } = syncFixtures();
  const req = EG.deriveRequirement(find(rows, 'MASTERS', 'Chungbuk'));
  assert.strictEqual(req.requirement_id, 'SHEET-MASTERS-CHUNGBUKNATIONALUNIVERSITY-MASTER');
  assert.strictEqual(req.program_id, 'MASTER');
  assert.strictEqual(req.gpa_min, 2.75);
  assert.strictEqual(req.gpa_scale, 4);
  assert.strictEqual(req.language_test, 'IELTS');
  assert.strictEqual(req.language_min, 5.5);
  assert.strictEqual(req.intake, '*');
  assert.strictEqual(req.active, true);
  assert.strictEqual(req.source, OPTS.sourceUrl);
  assert.strictEqual(JSON.parse(req.extra_criteria_json).length, 0);
});

test('deriveRequirement: dual-scale rows prefer the 4.0 scale', () => {
  const { rows } = syncFixtures();
  const req = EG.deriveRequirement(find(rows, 'BACHELORS', 'Chungbuk'));
  assert.strictEqual(req.gpa_min, 3);
  assert.strictEqual(req.gpa_scale, 4);
  assert.strictEqual(req.program_id, 'BACHELOR');
});

test('deriveRequirement: MOI-only row gets no language criterion but stays active on GPA', () => {
  const { rows } = syncFixtures();
  const req = EG.deriveRequirement(find(rows, 'MASTERS', 'Silla'));
  assert.strictEqual(req.language_test, '');
  assert.strictEqual(req.language_min, null);
  assert.strictEqual(req.gpa_min, 2.75);
  assert.strictEqual(req.active, true);
  assert.ok(/MOI/.test(req.notes));
});

test('deriveRequirement: TOPIK row maps to the Korean criterion', () => {
  const { rows } = syncFixtures();
  const req = EG.deriveRequirement(find(rows, 'BACHELORS', 'BIST'));
  assert.strictEqual(req.korean_required, true);
  assert.strictEqual(req.korean_min, 2);
  assert.strictEqual(req.active, true);
});

test('deriveRequirement: parsed deadline picks the nearest upcoming round', () => {
  const { rows } = syncFixtures();
  const row = find(rows, 'MASTERS', 'Gachon');
  // Every round is in the past at the fixture clock: the latest is kept.
  const past = EG.deriveRequirement(row);
  assert.strictEqual(past.deadline, '2026-11-11');
  // With a clock before the rounds, the nearest upcoming one is chosen.
  const future = EG.deriveRequirement(row, { nowIso: '2026-10-01T00:00:00.000Z' });
  assert.strictEqual(future.deadline, '2026-10-07');
  // The full list always travels for the eligibility engine.
  assert.deepStrictEqual(JSON.parse(future.deadline_dates), ['2026-10-07', '2026-10-14', '2026-10-15', '2026-11-11']);
});

test('deriveRequirement: no parsable criterion → inactive for review, never auto-eligible', () => {
  const { rows } = syncFixtures();
  const req = EG.deriveRequirement(find(rows, 'KLP_EAP', 'Korea University'));
  assert.strictEqual(req.active, false);
  assert.ok(/needs_review/.test(req.notes));
  const req2 = EG.deriveRequirement(find(rows, 'KLP_EAP', 'Daejin'));
  assert.strictEqual(req2.active, false);
});

test('deriveRequirement: KLP/EAP program routing', () => {
  const { rows } = syncFixtures();
  assert.strictEqual(EG.deriveRequirement(find(rows, 'KLP_EAP', 'BUFS')).program_id, 'KLP');
  assert.strictEqual(EG.deriveRequirement(find(rows, 'KLP_EAP', 'Hanseo')).program_id, 'EAP');
});

test('deriveRequirement: requirement ids are stable across runs (upsert key)', () => {
  const { rows } = syncFixtures();
  const a = EG.deriveRequirement(find(rows, 'MASTERS', 'Hanseo'), { nowIso: '2026-11-29T06:00:00.000Z' });
  const b = EG.deriveRequirement(find(rows, 'MASTERS', 'Hanseo'), { nowIso: '2026-11-30T06:00:00.000Z' });
  assert.strictEqual(a.requirement_id, b.requirement_id);
  assert.notStrictEqual(a.updated_at, b.updated_at);
});

test('requirement rows cover every tab row exactly once (no id collisions)', () => {
  const { rows } = syncFixtures();
  const ids = rows.map((r) => EG.deriveRequirement(r).requirement_id);
  assert.strictEqual(new Set(ids).size, ids.length);
});

// ---------------------------------------------------------------------------
// Phase 1: stable row ids and the criteria the requirement row must carry
// ---------------------------------------------------------------------------
const MINI_HEADER = 'No,University,Location,Degree,IELTS,CGPA,DOB,Majors,Application Deadline';

function mini(rows) {
  return [MINI_HEADER].concat(rows).join('\n');
}

test('row ids survive a row inserted above them in the sheet', () => {
  const before = EG.syncAll({ klpEap: read('klp_eap.csv'), bachelors: read('bachelors.csv'), masters: read('masters.csv') }, OPTS).rows;
  const csv = read('masters.csv');
  const lines = csv.split(/\r?\n/);
  // Insert one extra data row right after the header, renumbering everything.
  const headerAt = lines.findIndex((l) => /University/i.test(l));
  const injected = lines.slice(0, headerAt + 1)
    .concat(['1,Injected University,Seoul,Master,6.0,3.0/4,1996,• CS,'])
    .concat(lines.slice(headerAt + 1))
    .join('\n');
  const after = EG.syncAll({ klpEap: read('klp_eap.csv'), bachelors: read('bachelors.csv'), masters: injected }, OPTS).rows;
  const a = before.find((r) => r.sheet_tab === 'MASTERS' && /Chungbuk/.test(r.university_name));
  const b = after.find((r) => r.sheet_tab === 'MASTERS' && /Chungbuk/.test(r.university_name));
  assert.equal(a.university_row_id, b.university_row_id);
  assert.ok(after.some((r) => /Injected/.test(r.university_name)), 'the injected row parsed');
});

test('a duplicate university + degree track gets a collision suffix', () => {
  const csv = mini([
    '1,Alpha University,Seoul,Master,6.0,3.0/4,1996,• CS,',
    '2,Alpha University,Busan,Master,6.0,3.0/4,1996,• CS,'
  ]);
  const rows = EG.parseTab('MASTERS', csv, OPTS);
  assert.strictEqual(rows.length, 2);
  assert.notEqual(rows[0].university_row_id, rows[1].university_row_id);
  assert.match(rows[1].university_row_id, /^MASTERS-ALPHAUNIVERSITY-MASTER-[0-9a-f]{4}$/);
});

test('requirement rows carry birth year, TOEFL, MOI and the full deadline list', () => {
  const { rows } = syncFixtures();
  const chungbuk = EG.deriveRequirement(find(rows, 'MASTERS', 'Chungbuk'));
  assert.strictEqual(chungbuk.birth_year_min, 1996);
  assert.strictEqual(chungbuk.toefl_min, null);
  assert.strictEqual(chungbuk.moi_accepted, false);
  assert.strictEqual(chungbuk.deadline_dates, '');

  const tongmyong = EG.deriveRequirement(find(rows, 'MASTERS', 'Tongmyong'));
  assert.strictEqual(tongmyong.toefl_min, 80);

  const hanseo = EG.deriveRequirement(find(rows, 'MASTERS', 'Hanseo'));
  assert.strictEqual(hanseo.moi_accepted, true);

  const gachon = EG.deriveRequirement(find(rows, 'MASTERS', 'Gachon'));
  assert.deepStrictEqual(JSON.parse(gachon.deadline_dates), ['2026-10-07', '2026-10-14', '2026-10-15', '2026-11-11']);
});

test('requirement ids embed the stable row id and stay unique', () => {
  const { rows } = syncFixtures();
  for (const r of rows) {
    assert.strictEqual(EG.deriveRequirement(r).requirement_id, 'SHEET-' + r.university_row_id);
  }
});

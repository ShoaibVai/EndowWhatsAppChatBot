const test = require('node:test');
const assert = require('node:assert/strict');

const templates = require('../data/templates.seed.json');
const programs = require('../data/programs.seed.json');
const counselors = require('../data/counselors.seed.json');
const tables = require('../data/tables.json');
require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
const voice = globalThis.EG.voice;

test('message categories have 10 variations, with extra follow-up variants', () => {
  const counts = {};
  for (const t of templates) {
    if (['field_prompt', 'question_prompt', 'affirmation'].includes(t.category)) continue;
    counts[t.category] = (counts[t.category] || 0) + 1;
  }
  assert.equal(Object.keys(counts).length, 18);
  for (const [category, count] of Object.entries(counts)) {
    if (category === 'followup') {
      assert.ok(count >= 20, `followup has ${count}`);
    } else {
      assert.equal(count, 10, `${category} has ${count}`);
    }
  }
});

test('unified question prompts have five variants per prompt and language', () => {
  const prompts = templates.filter((t) => t.category === 'question_prompt');
  assert.equal(prompts.length, 30);
  const byKey = {};
  for (const p of prompts) {
    const key = `${p.prompt_key}/${p.language}`;
    byKey[key] = (byKey[key] || 0) + 1;
  }
  assert.equal(Object.keys(byKey).length, 6);
  for (const [key, count] of Object.entries(byKey)) assert.equal(count, 5, key);
  assert.ok(!byKey['program_goal/en'], 'programme goal is no longer asked');
  assert.ok(!byKey['academic_records/en'], 'academic records stage is gone');
});

test('the affirmation bank has twelve rows per language', () => {
  const rows = templates.filter((t) => t.category === 'affirmation');
  assert.equal(rows.length, 36);
  for (const lang of ['en', 'bn', 'banglish']) {
    assert.equal(rows.filter((r) => r.language === lang).length, 12, lang);
  }
});

test('the seeded question prompts keep a matching offline voice bank', () => {
  for (const row of templates.filter((t) => t.category === 'question_prompt')) {
    const bank = voice.PROMPT_Q[row.prompt_key] && voice.PROMPT_Q[row.prompt_key][row.language];
    assert.ok(bank && bank.length === 5, `${row.prompt_key}/${row.language}`);
    assert.ok(String(row.body || '').trim().length > 0, row.template_id);
  }
});

test('student and conversation tables carry the branch fields', () => {
  const student = new Set(tables.eg_students.map((c) => c.name));
  for (const col of ['last_education', 'education_branch', 'program_eligibility', 'eligible_programs', 'programme_field', 'study_gap_years']) {
    assert.ok(student.has(col), col);
  }
  for (const level of ['ssc', 'hsc', 'bachelor', 'masters', 'phd', 'diploma', 'other']) {
    for (const suffix of ['year', 'gpa', 'scale']) assert.ok(student.has(`${level}_${suffix}`), `${level}_${suffix}`);
  }
  const conv = new Set(tables.eg_conversations.map((c) => c.name));
  assert.ok(conv.has('last_affirmations'));
  const tpl = new Set(tables.eg_templates.map((c) => c.name));
  assert.ok(tpl.has('prompt_key'));
});

test('field prompts cover every language for every prompted field', () => {
  const prompts = templates.filter((t) => t.category === 'field_prompt');
  assert.equal(prompts.length, 78);
  const byField = {};
  for (const p of prompts) {
    const m = p.template_id.match(/^fp_(.+)_(en|bn|banglish)$/);
    assert.ok(m, p.template_id);
    byField[m[1]] = byField[m[1]] || new Set();
    byField[m[1]].add(m[2]);
  }
  assert.equal(Object.keys(byField).length, 26);
  assert.ok(!byField.gender, 'gender is no longer collected');
  assert.ok(!byField.nationality, 'nationality is no longer collected');
  for (const [field, langs] of Object.entries(byField)) {
    assert.deepEqual([...langs].sort(), ['banglish', 'bn', 'en'], field);
  }
});

test('seed ids are unique and bodies are non-empty', () => {
  const ids = new Set();
  for (const t of templates) {
    assert.ok(!ids.has(t.template_id), `duplicate ${t.template_id}`);
    ids.add(t.template_id);
    assert.ok(String(t.body || '').trim().length > 0, `empty body ${t.template_id}`);
    assert.ok(['en', 'bn', 'banglish'].includes(t.language), `bad language ${t.template_id}`);
  }
});

test('programmes and counselors are coherent', () => {
  assert.deepEqual(programs.map((p) => p.program_id), ['EAP', 'KLP', 'BACHELOR', 'MASTER', 'PHD']);
  for (const p of programs) {
    assert.ok(Array.isArray(p.intakes) && p.intakes.length > 0, p.program_id);
    assert.equal(JSON.parse(JSON.stringify(p.intakes)).length, p.intakes.length);
  }
  assert.equal(counselors.length, 7);
  assert.equal(counselors.filter((c) => c.active).length, 7);
  for (const c of counselors) {
    assert.ok(Array.isArray(c.programs) && c.programs.length > 0, c.counselor_id);
    assert.ok(c.max_capacity > 0, c.counselor_id);
  }
});

test('every table in the generator is present in the schema file', () => {
  const expected = ['eg_students', 'eg_counselors', 'eg_assignments', 'eg_programs', 'eg_requirements', 'eg_templates', 'eg_conversations', 'eg_messages', 'eg_lead_sync', 'eg_turns', 'eg_universities'];
  assert.deepEqual(Object.keys(tables).sort(), expected.sort());
  for (const [name, cols] of Object.entries(tables)) {
    assert.ok(cols.length > 5, name);
    const seen = new Set();
    for (const c of cols) {
      assert.ok(!seen.has(c.name), `${name}.${c.name} duplicated`);
      seen.add(c.name);
      assert.ok(['string', 'number', 'boolean', 'date'].includes(c.type), `${name}.${c.name} type`);
    }
  }
});

test('the lead sync table carries the outbound audit columns', () => {
  const cols = new Set(tables.eg_lead_sync.map((c) => c.name));
  for (const col of ['sync_id', 'reference', 'idempotency_key', 'payload_json', 'status', 'attempt', 'http_status', 'remote_lead_id', 'error', 'next_retry_ms']) {
    assert.ok(cols.has(col), col);
  }
});

#!/usr/bin/env node
// Seed the live n8n Data Tables with the committed programmes, counselors and
// active requirements. Idempotent: the three reference tables are replaced.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTAINER = process.env.EG_PG_CONTAINER || 'edubot-postgres-1';
const PGUSER = process.env.EG_PG_USER || 'edubot';
const PGDATA = process.env.EG_PG_DATABASE || 'n8n';
const IDS = {
  programs: 'zPa7OlmOgFQj4J6W',
  counselors: '11w5do1jE1j3PNxJ',
  requirements: 'eNYJWyvBmGZz49jm',
  assignments: 'bK5TGM737IeGftZR'
};
const data = (n) => JSON.parse(readFileSync(join(ROOT, 'data', n), 'utf8'));
const sh = (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8' });
const q = (v) => (v === null || v === undefined ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'");
const n = (v) => (v === null || v === undefined ? 'NULL' : String(Number(v)));
const b = (v) => (v === true ? 'TRUE' : v === false ? 'FALSE' : 'NULL');
const now = new Date().toISOString();

const programs = data('programs.seed.json');
const counselors = data('counselors.seed.json');
const requirements = data('requirements.seed.json');

const sql = ['begin;'];
sql.push(`delete from "data_table_user_${IDS.assignments}";`);
sql.push(`delete from "data_table_user_${IDS.programs}";`);
sql.push(`delete from "data_table_user_${IDS.counselors}";`);
sql.push(`delete from "data_table_user_${IDS.requirements}";`);

for (const p of programs) {
  sql.push(`insert into "data_table_user_${IDS.programs}" (program_id,name,level,duration_months,intakes,description,required_documents,min_age,max_age,active,sort_order,updated_at) values (${q(p.program_id)},${q(p.name)},${q(p.level)},${n(p.duration_months)},${q(JSON.stringify(p.intakes))},${q(p.description)},${q(JSON.stringify(p.required_documents))},${n(p.min_age)},${n(p.max_age)},${b(p.active)},${n(p.sort_order)},${q(now)});`);
}
for (const c of counselors) {
  sql.push(`insert into "data_table_user_${IDS.counselors}" (counselor_id,name,email,phone,wa_number,programs,languages,max_capacity,active_assignments,active,priority,last_assigned_ms,timezone,is_sample,notes,created_at,updated_at,version) values (${q(c.counselor_id)},${q(c.name)},${q(c.email)},${q(c.phone)},${q(c.wa_number)},${q(JSON.stringify(c.programs))},${q(JSON.stringify(c.languages))},${n(c.max_capacity)},${n(c.active_assignments || 0)},${b(c.active)},${n(c.priority)},${n(c.last_assigned_ms || 0)},${q(c.timezone)},${b(c.is_sample)},${q(c.notes)},${q(now)},${q(now)},0);`);
}
for (const r of requirements) {
  sql.push(`insert into "data_table_user_${IDS.requirements}" (requirement_id,university_id,university_name,program_id,intake,gpa_min,gpa_scale,language_test,language_min,korean_required,korean_min,backlogs_max,work_experience_required,work_years_min,portfolio_required,interview_required,research_required,deadline,tuition_usd,scholarship_available,extra_criteria_json,source,active,effective_from,effective_to,notes,updated_at) values (${q(r.requirement_id)},${q(r.university_id)},${q(r.university_name)},${q(r.program_id)},${q(r.intake)},${n(r.gpa_min)},${n(r.gpa_scale)},${q(r.language_test)},${n(r.language_min)},${b(r.korean_required)},${n(r.korean_min)},${n(r.backlogs_max)},${b(r.work_experience_required)},${n(r.work_years_min)},${b(r.portfolio_required)},${b(r.interview_required)},${b(r.research_required)},${q(r.deadline)},${n(r.tuition_usd)},${b(r.scholarship_available)},${q(r.extra_criteria_json || '[]')},${q(r.source)},${b(r.active)},${q(r.effective_from)},${q(r.effective_to)},${q(r.notes)},${q(now)});`);
}
sql.push('commit;');

const dir = mkdtempSync(join(tmpdir(), 'eg-seed-'));
const file = join(dir, 'seed.sql');
writeFileSync(file, sql.join('\n'), 'utf8');
sh('docker', ['cp', file, `${CONTAINER}:/tmp/eg-seed.sql`]);
try {
  sh('docker', ['exec', CONTAINER, 'psql', '-U', PGUSER, '-d', PGDATA, '-v', 'ON_ERROR_STOP=1', '-f', '/tmp/eg-seed.sql']);
} finally {
  try { sh('docker', ['exec', CONTAINER, 'rm', '-f', '/tmp/eg-seed.sql']); } catch { /* ignore */ }
}
console.log(`Seeded ${programs.length} programmes, ${counselors.length} counselors, ${requirements.length} requirements.`);

#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Sync data/templates.seed.json into the live eg_templates Data Table.
//
//  EG · 00 Setup only inserts templates whose primary key is missing, so a
//  wording change in the committed seed never reaches a running deployment.
//  This tool applies the seed as an idempotent upsert:
//
//    * UPDATEs every existing template_id with the current body/slots/metadata
//      while preserving use_count and last_used_ms (rotation history).
//    * INSERTs any seed row that is not in the table yet.
//    * DELETEs field prompts for fields the bot no longer collects.
//
//  Usage:
//    node tools/sync-templates.mjs            # apply
//    node tools/sync-templates.mjs --dry-run  # print the SQL, change nothing
// ---------------------------------------------------------------------------
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTAINER = process.env.EG_PG_CONTAINER || 'edubot-postgres-1';
const PGUSER = process.env.EG_PG_USER || 'edubot';
const PGDATA = process.env.EG_PG_DATABASE || 'n8n';
const dryRun = process.argv.includes('--dry-run');

const REMOVED_PROMPTS = {
  field_prompt: ['gender', 'nationality'],
  question_prompt: ['program_goal', 'academic_records']
};
const removedCount = Object.values(REMOVED_PROMPTS).reduce((a, b) => a + b.length, 0);

const sh = (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8' });
const q = (v) => (v === null || v === undefined ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'");
const n = (v) => (v === null || v === undefined ? 'NULL' : String(Number(v)));
const b = (v) => (v === true ? 'TRUE' : v === false ? 'FALSE' : 'NULL');

const templates = JSON.parse(readFileSync(join(ROOT, 'data', 'templates.seed.json'), 'utf8'));

// Resolve the physical table name from the logical Data Table name.
const idRow = sh('docker', ['exec', CONTAINER, 'psql', '-U', PGUSER, '-d', PGDATA, '-t', '-A', '-c',
  "select id from data_table where name='eg_templates';"]).trim();
if (!idRow) { console.error('eg_templates Data Table not found'); process.exit(1); }
const table = `data_table_user_${idRow}`;

const now = new Date().toISOString();
const sql = ['begin;'];

// 1. Idempotent upsert of every seed row; rotation history is untouched.
for (const t of templates) {
  const cols = 'template_id,category,prompt_key,language,variation_no,body,slots,active,weight,notes,updated_at';
  const vals = [q(t.template_id), q(t.category), q(t.prompt_key), q(t.language), n(t.variation_no),
    q(t.body), q(t.slots || '[]'), b(t.active), n(t.weight), q(t.notes), q(now)].join(',');
  const updates = [
    `category=${q(t.category)}`, `prompt_key=${q(t.prompt_key)}`, `language=${q(t.language)}`,
    `variation_no=${n(t.variation_no)}`, `body=${q(t.body)}`, `slots=${q(t.slots || '[]')}`,
    `active=${b(t.active)}`, `weight=${n(t.weight)}`, `updated_at=${q(now)}`
  ].join(', ');
  sql.push(`update "${table}" set ${updates} where template_id=${q(t.template_id)};`);
  sql.push(`insert into "${table}" (${cols},use_count,last_used_ms) select ${vals},0,0 where not exists (select 1 from "${table}" where template_id=${q(t.template_id)});`);
}

// 2. Drop prompts for stages/fields the intake no longer has.
const deleteClauses = Object.entries(REMOVED_PROMPTS)
  .map(([cat, keys]) => `(category='${cat}' and prompt_key in (${keys.map(q).join(', ')}))`)
  .join(' or ');
sql.push(`delete from "${table}" where ${deleteClauses};`);
sql.push('commit;');
const body = sql.join('\n') + '\n';

if (dryRun) {
  const dir = mkdtempSync(join(tmpdir(), 'eg-tpl-'));
  const file = join(dir, 'sync-templates.sql');
  writeFileSync(file, body, 'utf8');
  console.log(`--dry-run: ${templates.length} template upserts + ${removedCount} prompt removals`);
  console.log(`SQL written to ${file}`);
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'eg-tpl-'));
const file = join(dir, 'sync-templates.sql');
writeFileSync(file, body, 'utf8');
sh('docker', ['cp', file, `${CONTAINER}:/tmp/eg-sync-templates.sql`]);
try {
  sh('docker', ['exec', CONTAINER, 'psql', '-U', PGUSER, '-d', PGDATA, '-v', 'ON_ERROR_STOP=1', '-f', '/tmp/eg-sync-templates.sql']);
} finally {
  try { sh('docker', ['exec', CONTAINER, 'rm', '-f', '/tmp/eg-sync-templates.sql']); } catch { /* ignore */ }
}
console.log(`Synced ${templates.length} templates into ${table}; removed prompts: ${JSON.stringify(REMOVED_PROMPTS)}.`);

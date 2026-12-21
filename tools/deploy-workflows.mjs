#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Deploy the built workflow JSON into the running n8n instance.
//
//  n8n 2.x keeps an active workflow in workflow_published_version, whose
//  content is a row in workflow_history. Updating only workflow_entity is not
//  enough. This script writes both and bumps the version, then (by default)
//  restarts n8n so webhooks re-register.
//
//  Usage:
//    node tools/deploy-workflows.mjs            # deploy + restart n8n
//    node tools/deploy-workflows.mjs --no-restart
//    node tools/deploy-workflows.mjs --dry-run
// ---------------------------------------------------------------------------
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WF_DIR = join(ROOT, 'n8n', 'workflows');
const CONTAINER = process.env.EG_PG_CONTAINER || 'edubot-postgres-1';
const PGUSER = process.env.EG_PG_USER || 'edubot';
const PGDATA = process.env.EG_PG_DATABASE || 'n8n';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const restart = !args.includes('--no-restart');

function sh(cmd, cmdArgs, opts = {}) {
  return execFileSync(cmd, cmdArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function psql(sql) {
  return sh('docker', ['exec', CONTAINER, 'psql', '-U', PGUSER, '-d', PGDATA, '-t', '-A', '-F', '\t', '-c', sql]);
}

const rows = psql(`select id,name,active,settings from "workflow_entity" where name like 'EG %' or name like 'EG · %' order by name;`)
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [id, name, active, settings] = line.split('\t');
    return { id, name, active: active === 't', settings: settings || '{}' };
  });
const byName = new Map(rows.map((r) => [r.name, r]));

const files = readdirSync(WF_DIR).filter((f) => /^eg-\d+.*\.json$/.test(f)).sort();
const now = new Date().toISOString();
const statements = [];
const summary = [];

for (const file of files) {
  const wf = JSON.parse(readFileSync(join(WF_DIR, file), 'utf8'));
  const row = byName.get(wf.name);
  if (!row) {
    summary.push(`SKIP  ${file} (${wf.name}) — not imported`);
    continue;
  }
  const versionId = randomUUID();
  const nodes = JSON.stringify(wf.nodes);
  const connections = JSON.stringify(wf.connections);
  // Preserve instance-specific settings that the built JSON does not carry,
  // above all `errorWorkflow`: a redeploy must not silently disable EG · 08.
  const existingSettings = (() => {
    try { return JSON.parse(row.settings || '{}') || {}; } catch (e) { return {}; }
  })();
  const settings = JSON.stringify(Object.assign({}, existingSettings, wf.settings || {}));
  const meta = JSON.stringify(wf.meta || {});
  const activeVersion = row.active ? `'${versionId}'` : 'NULL';

  // `settings` must go into the published version row too: n8n 3.x reads the
  // execution-saving behaviour (saveDataSuccessExecution etc.) from the
  // history row it executes, not from workflow_entity. Without it the row's
  // settings are `{}` and n8n falls back to saving every successful execution.
  statements.push(`insert into "workflow_history" ("versionId","workflowId",authors,"createdAt","updatedAt",nodes,connections,name,autosaved,description,"nodeGroups",settings) values ('${versionId}','${row.id}','deploy-script', now(), now(), $wf$${nodes}$wf$::json, $wf$${connections}$wf$::json, $name$${wf.name}$name$, false, '', '[]'::json, $egsettings$${settings}$egsettings$::json);`);
  statements.push(`update "workflow_published_version" set "publishedVersionId"='${versionId}', "updatedAt"=now() where "workflowId"='${row.id}';`);
  statements.push(`update "workflow_entity" set nodes=$wf$${nodes}$wf$::json, connections=$wf$${connections}$wf$::json, settings=$wf$${settings}$wf$::json, meta=$wf$${meta}$wf$::json, "versionId"='${versionId}', "activeVersionId"=${activeVersion}, "versionCounter"=coalesce("versionCounter",0)+1, "updatedAt"=now() where id='${row.id}';`);
  summary.push(`OK    ${file} -> ${wf.name} (${row.id}) ${row.active ? '[active]' : '[inactive]'}`);
}

const sql = `begin;\n${statements.join('\n')}\ncommit;\n`;
if (dryRun) {
  console.log(summary.join('\n'));
  console.log(`\n--dry-run: ${statements.length} statements, not applied.`);
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'eg-deploy-'));
const sqlFile = join(dir, 'deploy.sql');
writeFileSync(sqlFile, sql, 'utf8');
sh('docker', ['cp', sqlFile, `${CONTAINER}:/tmp/eg-deploy.sql`]);
try {
  sh('docker', ['exec', CONTAINER, 'psql', '-U', PGUSER, '-d', PGDATA, '-v', 'ON_ERROR_STOP=1', '-f', '/tmp/eg-deploy.sql']);
} finally {
  try { sh('docker', ['exec', CONTAINER, 'rm', '-f', '/tmp/eg-deploy.sql']); } catch { /* ignore */ }
}

console.log(summary.join('\n'));
console.log(`\nDeployed ${statements.length / 3} workflows at ${now}.`);

if (restart) {
  console.log('Restarting n8n so webhooks re-register…');
  sh('docker', ['restart', process.env.EG_N8N_CONTAINER || 'edubot-n8n-1']);
  console.log('n8n restarted.');
}

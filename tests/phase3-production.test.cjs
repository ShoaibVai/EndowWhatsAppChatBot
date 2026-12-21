// ============================================================================
//  Phase 3 — production scale: Postgres mirror, migration tool, queue mode.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('the migration defines every Data Table with a primary key', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '001_initial_schema.sql'), 'utf8');
  const tables = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tables.json'), 'utf8'));
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS edubot/);
  for (const table of Object.keys(tables)) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS edubot\\.${table} \\(`), table);
  }
  for (const pk of [
    'PRIMARY KEY (student_id)',
    'PRIMARY KEY (conversation_id)',
    'PRIMARY KEY (message_id)',
    'PRIMARY KEY (assignment_id)',
    'PRIMARY KEY (requirement_id)',
    'PRIMARY KEY (university_row_id)'
  ]) assert.ok(sql.includes(pk), pk);
  // Hot paths are indexed.
  assert.match(sql, /idx_eg_messages_conversation_created/);
  assert.match(sql, /idx_eg_conversations_lease/);
  assert.match(sql, /idx_eg_lead_sync_retry/);
  // Foreign keys keep a deleted conversation from orphaning messages.
  assert.match(sql, /FOREIGN KEY \(conversation_id\) REFERENCES edubot\.eg_conversations/);
});

test('the migration tool emits idempotent upserts and escapes quotes', async () => {
  const M = await import('../tools/migrate-to-postgres.mjs');
  const rows = [{
    requirement_id: "SHEET-s'1",
    program_id: 'MASTER',
    active: true,
    note: "it's"
  }];
  const sql = M.insertsFor('eg_requirements', rows);
  assert.equal(sql.length, 1);
  assert.match(sql[0], /INSERT INTO edubot\.eg_requirements/);
  assert.match(sql[0], /ON CONFLICT \(requirement_id\) DO UPDATE SET/);
  assert.match(sql[0], /'SHEET-s''1'/);
  assert.match(sql[0], /'MASTER'/);
  assert.match(sql[0], /TRUE/);
});

test('the schema emitter covers every table', async () => {
  const M = await import('../tools/migrate-to-postgres.mjs');
  const sql = M.schemaSql();
  const tables = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tables.json'), 'utf8'));
  for (const table of Object.keys(tables)) assert.match(sql, new RegExp(`edubot\\.${table}`), table);
});

test('docker compose runs queue mode with Redis and a 10-job worker', () => {
  const yml = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
  assert.match(yml, /^ {2}redis:/m);
  assert.match(yml, /^ {2}n8n-worker:/m);
  assert.match(yml, /command: worker --concurrency=10/);
  assert.match(yml, /N8N_RUNNERS_ENABLED: "true"/);
  assert.match(yml, /EXECUTIONS_MODE: queue/);
  assert.match(yml, /QUEUE_BULL_REDIS_PORT: "6379"/);
  assert.match(yml, /redis_data:/);
  // Both processes share one environment block.
  assert.match(yml, /environment: \*n8n-environment/);
});

test('the build supports postgres and external-lib targets', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'build-workflows.mjs'), 'utf8');
  assert.match(src, /argValue\('storage'/);
  assert.match(src, /--external-libs/);
  assert.match(src, /\/opt\/eg-lib/);
  assert.match(src, /db\/generated\/data-tables\.postgres\.sql/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts['build:postgres']);
  assert.ok(pkg.scripts['build:external']);
  assert.ok(pkg.scripts['migrate:postgres']);
});

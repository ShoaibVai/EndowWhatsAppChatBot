// ============================================================================
//  Phase 1 hardening — wiring contracts on the generated workflows.
//  These assertions fail if a later rebuild drops a gate or restores a bug.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WF_DIR = path.join(__dirname, '..', 'n8n', 'workflows');
const cache = {};
function wf(file) {
  if (!cache[file]) cache[file] = JSON.parse(fs.readFileSync(path.join(WF_DIR, file), 'utf8'));
  return cache[file];
}
function node(file, name) {
  const n = wf(file).nodes.find((x) => x.name === name);
  assert.ok(n, `${file}: missing node ${name}`);
  return n;
}
function js(file, name) {
  return node(file, name).parameters.jsCode || '';
}
function connected(file, from, to, out = 0) {
  const c = wf(file).connections[from];
  if (!c || !c.main || !c.main[out]) return false;
  return c.main[out].some((x) => x.node === to);
}

test('no generated Init/Auth node still uses the fail-open secret check', () => {
  for (const file of fs.readdirSync(WF_DIR).filter((f) => f.endsWith('.json'))) {
    for (const n of wf(file).nodes) {
      const src = n.parameters && n.parameters.jsCode;
      if (!src) continue;
      assert.ok(!src.includes('!expected || got === expected'), `${file}:${n.name} is fail-open`);
      assert.ok(!src.includes('if (expected && got !== expected) return [];'), `${file}:${n.name} is fail-open`);
    }
  }
});

test('node ids are deterministic UUIDs (stable rebuild diffs)', () => {
  const re = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  // Nodes seeded by hand in production keep readable, stable `eg-` ids; they
  // are deterministic too, so a rebuild never churns them.
  const seeded = /^eg-[a-z0-9-]+$/;
  for (const file of fs.readdirSync(WF_DIR).filter((f) => f.endsWith('.json'))) {
    for (const n of wf(file).nodes) assert.ok(re.test(n.id) || seeded.test(n.id), `${file}:${n.name} id=${n.id}`);
  }
});

test('EG · 05 releases the assignment lock on the error path', () => {
  assert.ok(node('eg-05-assign.json', 'Release Error'));
  assert.ok(connected('eg-05-assign.json', 'IF Existing', 'Release Error', 1));
  assert.ok(connected('eg-05-assign.json', 'Release Error', 'Error Out'));
  const cols = node('eg-05-assign.json', 'Release Error').parameters.columns.value;
  assert.equal(cols.assignment_lease_owner, '');
});

test('EG · 05 creates a missing lock row instead of queueing it as lock_busy', () => {
  assert.ok(node('eg-05-assign.json', 'IF Lock Needs Insert'));
  assert.ok(node('eg-05-assign.json', 'Insert Lock Row'));
  assert.ok(connected('eg-05-assign.json', 'IF Lock Free', 'IF Lock Needs Insert', 1));
  assert.ok(connected('eg-05-assign.json', 'IF Lock Needs Insert', 'Insert Lock Row', 0));
  assert.ok(connected('eg-05-assign.json', 'IF Lock Needs Insert', 'Get Contention Student', 1));
  assert.ok(connected('eg-05-assign.json', 'Insert Lock Row', 'Get Lock After Insert'));
  assert.ok(connected('eg-05-assign.json', 'Get Lock After Insert', 'Check Lock'));
  const cols = node('eg-05-assign.json', 'Insert Lock Row').parameters.columns.value;
  assert.match(String(cols.conversation_id), /lock_id/);
  assert.match(String(cols.version), /version/);
  assert.match(String(cols.assignment_lease_owner), /owner/);
});

test('EG · 05 promotes a queued row by result, not by the request body', () => {
  assert.match(String(node('eg-05-assign.json', 'IF Queued Assign').parameters.conditions.conditions[0].leftValue), /result\.promoted/);
  const f = node('eg-05-assign.json', 'Update Assigned Row').parameters.filters.conditions[0];
  assert.match(String(f.keyValue), /result\.assignment\.assignment_id/);
});

test('EG · 07 retention uses only supported Data Table filters', () => {
  for (const n of wf('eg-07-sweeper.json').nodes) {
    const conds = n.parameters && n.parameters.filters && n.parameters.filters.conditions;
    if (!conds) continue;
    for (const c of conds) assert.notEqual(c.condition, 'notEquals', `${n.name} uses unsupported notEquals`);
  }
});

test('EG · 06 repairs system notices without inventing a question', () => {
  const src = js('eg-06-reply.json', 'Repair');
  assert.match(src, /const isIntake = INTAKE\.indexOf\(init\.category\) > -1/);
  assert.match(src, /EG\.outbound\.categoryFallback\(init\.category, init\.language\)/);
  // nextQuestion stays inside the intake branch only.
  assert.match(src, /else if \(!isIntake\)/);
});

test('EG · 07 gates the nudge bump on a successful send and passes lead_state', () => {
  assert.ok(node('eg-07-sweeper.json', 'IF Followup Sent'));
  assert.ok(connected('eg-07-sweeper.json', 'Reply Followup', 'IF Followup Sent'));
  assert.ok(connected('eg-07-sweeper.json', 'IF Followup Sent', 'Build Followup Update', 0));
  assert.ok(connected('eg-07-sweeper.json', 'Build Followup Update', 'Update Followup'));
  const payload = js('eg-07-sweeper.json', 'Build Followup Payload');
  assert.match(payload, /lead_state: leadState/);
  assert.match(payload, /EG\.leadstate\.load/);
  assert.match(payload, /next_missing/);
  // Anti-repeat: carry the recipient's already-sent template ids and hashes
  // into selection, and vary the selection seed per nudge.
  assert.match(payload, /recent_template_ids:/);
  assert.match(payload, /recent_outbound_hashes:/);
  assert.match(payload, /seed:.*nudge_count/);
  const updateSrc = js('eg-07-sweeper.json', 'Build Followup Update');
  assert.match(updateSrc, /EG\.state\.recordOutbound/);
  const update = node('eg-07-sweeper.json', 'Update Followup').parameters.columns.value;
  assert.match(String(update.recent_template_ids), /\$json\.recent_template_ids/);
  assert.match(String(update.recent_outbound_hashes), /\$json\.recent_outbound_hashes/);
});

test('EG · 06 uses the nudge seed and guards against a recently sent body', () => {
  const init = js('eg-06-reply.json', 'Init');
  assert.match(init, /recent_outbound_hashes:/);
  assert.match(init, /seed: String\(b\.seed \|\| ''\)/);
  const select = js('eg-06-reply.json', 'Select Template');
  assert.match(select, /seed: init\.seed \|\| init\.conversation_id/);
  const validate = js('eg-06-reply.json', 'Validate');
  assert.match(validate, /recentHashes: init\.recent_outbound_hashes/);
});

test('EG · 09 admin mutations bump version, clear the lease and supersede', () => {
  for (const name of ['Pause Admin', 'Resume Admin', 'Close Admin', 'Update Conversation Admin']) {
    const cols = node('eg-09-admin.json', name).parameters.columns.value;
    assert.equal(cols.processing_owner, '', `${name} clears processing_owner`);
    assert.equal(cols.processing_expires_ms, 0, `${name} clears processing_expires_ms`);
    assert.match(String(cols.version), /version \|\| 0\) \+ 1/, `${name} bumps version`);
  }
  for (const name of ['Supersede Queued', 'Supersede Assigned', 'Supersede Active']) {
    assert.ok(node('eg-09-admin.json', name), name);
  }
  assert.ok(connected('eg-09-admin.json', 'IF Admin Assignment', 'Supersede Queued'));
  assert.ok(connected('eg-09-admin.json', 'Supersede Queued', 'Supersede Assigned'));
  assert.ok(connected('eg-09-admin.json', 'Supersede Assigned', 'Supersede Active'));
  assert.ok(connected('eg-09-admin.json', 'Supersede Active', 'Insert Admin Assignment'));
  assert.ok(node('eg-09-admin.json', 'Chat Missing'));
  assert.ok(connected('eg-09-admin.json', 'IF Chat Exists', 'Chat Missing', 1));
});

test('EG · 10 is gated, non-blocking and drains a batch of 10', () => {
  assert.ok(node('eg-10-leadsync.json', 'IF Enabled'));
  assert.ok(node('eg-10-leadsync.json', 'IF Age Blocked'));
  assert.ok(connected('eg-10-leadsync.json', 'IF Authorized', 'IF Age Blocked'));
  assert.ok(connected('eg-10-leadsync.json', 'IF Age Blocked', 'IF Enabled', 1));
  assert.ok(connected('eg-10-leadsync.json', 'IF Enabled', 'Build Payload', 0));
  assert.ok(node('eg-10-leadsync.json', 'IF Retry Enabled'));
  assert.ok(connected('eg-10-leadsync.json', 'Retry Schedule', 'IF Retry Enabled'));
  // The inline Wait loop is gone: a 10 s send must not hold the execution.
  assert.ok(!wf('eg-10-leadsync.json').nodes.some((n) => n.name === 'Wait Retry'));
  assert.ok(!wf('eg-10-leadsync.json').nodes.some((n) => n.name === 'Bump Attempt'));
  assert.ok(connected('eg-10-leadsync.json', 'Parse Response', 'Finalize Result'));
  const send = node('eg-10-leadsync.json', 'Send Lead').parameters.options.timeout;
  assert.match(String(send), /Math\.min\(Number\(\$env\.EG_LEAD_SYNC_TIMEOUT_MS \|\| 15000\), 10000\)/);
  assert.match(js('eg-10-leadsync.json', 'Build Retry Request'), /due\.slice\(0, 10\)/);
  assert.match(js('eg-10-leadsync.json', 'Parse Response'), /retryStates/);
});

test('EG · 08 alerts before the database write, on two independent channels', () => {
  const n = (name) => node('eg-08-ops.json', name);
  // Alerting must not depend on the data table: the DB is often the failure,
  // so the dedupe read fails open and alerts still reach both channels.
  assert.ok(connected('eg-08-ops.json', 'Build Event', 'Get Recent Errors'));
  assert.ok(connected('eg-08-ops.json', 'Get Recent Errors', 'Alert Plan'));
  assert.ok(connected('eg-08-ops.json', 'Alert Plan', 'IF Alert Notify'));
  assert.ok(connected('eg-08-ops.json', 'IF Alert Notify', 'IF Primary URL', 0));
  assert.ok(connected('eg-08-ops.json', 'IF Alert Notify', 'Log Error', 1));
  assert.equal(n('Get Recent Errors').continueOnFail, true);
  assert.equal(js('eg-08-ops.json', 'Alert Plan').includes('total % 10'), true);
  assert.equal(js('eg-08-ops.json', 'Alert Plan').includes('prior === 0'), true);
  const recent = n('Get Recent Errors').parameters.filters.conditions;
  assert.ok(recent.some((c) => c.keyName === 'created_ms' && /900000/.test(String(c.keyValue))));
  assert.ok(!wf('eg-08-ops.json').connections['Build Event'].main[0].some((c) => c.node === 'Log Error'));
  assert.ok(connected('eg-08-ops.json', 'IF Primary URL', 'Notify Primary', 0));
  assert.ok(connected('eg-08-ops.json', 'Notify Primary', 'IF Secondary URL'));
  assert.ok(connected('eg-08-ops.json', 'IF Secondary URL', 'Notify Secondary', 0));
  assert.ok(connected('eg-08-ops.json', 'Notify Secondary', 'Log Error'));
  assert.equal(n('Log Error').continueOnFail, true);
  assert.match(String(n('Notify Primary').parameters.url), /EG_OPS_WEBHOOK_URL/);
  assert.match(String(n('Notify Secondary').parameters.url), /EG_OPS_ALERT_URL/);
  assert.match(String(n('Notify Primary').parameters.jsonBody), /Alert Plan/);
  assert.match(String(n('Notify Secondary').parameters.jsonBody), /Alert Plan/);
  const meta = js('eg-08-ops.json', 'Build Event');
  assert.match(meta, /alert_key/);
  assert.match(meta, /node: nodeName/);
  assert.ok(!/p\.error \|\| null/.test(meta), 'meta_json must not store the raw error object');
});

test('EG · 11 has an explicit authorized gate and response', () => {
  assert.ok(node('eg-11-sheetsync.json', 'IF Sync Authorized'));
  assert.ok(node('eg-11-sheetsync.json', 'Unauthorized'));
  assert.ok(connected('eg-11-sheetsync.json', 'Sync Auth', 'IF Sync Authorized'));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Sync Authorized', 'Get Previous Universities', 0));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Sync Authorized', 'Unauthorized', 1));
});

// --- audit remediation: acknowledgement, recovery, alerting, edge ----------
test('EG · 02 acknowledges 202 only after the inbound row is durable', () => {
  assert.equal(node('eg-02-orchestrator.json', 'Orchestrator Webhook').parameters.responseMode, 'responseNode');
  assert.ok(connected('eg-02-orchestrator.json', 'Insert Conversation', 'Inbound Row'));
  assert.ok(connected('eg-02-orchestrator.json', 'IF Acquired', 'Inbound Row', 0));
  assert.ok(connected('eg-02-orchestrator.json', 'Inbound Row', 'IF Persist Needed'));
  assert.ok(connected('eg-02-orchestrator.json', 'IF Persist Needed', 'Insert Inbound', 0));
  assert.ok(connected('eg-02-orchestrator.json', 'IF Persist Needed', 'Respond Accepted', 1));
  assert.ok(connected('eg-02-orchestrator.json', 'Insert Inbound', 'Respond Accepted'));
  assert.ok(connected('eg-02-orchestrator.json', 'Respond Accepted', 'Get Recent'));
  assert.ok(!connected('eg-02-orchestrator.json', 'IF Acquired', 'Respond Accepted'));
  assert.equal(node('eg-02-orchestrator.json', 'Respond Accepted').parameters.options.responseCode, 202);
  assert.ok(connected('eg-02-orchestrator.json', 'IF Busy', 'Respond Busy', 0));
  assert.ok(connected('eg-02-orchestrator.json', 'IF Acquired', 'Respond Lost Lease', 1));
});

test('EG · 01 leaves the row pending when the orchestrator is busy or times out', () => {
  const call = node('eg-01-inbound.json', 'Call Orchestrator');
  assert.match(String(call.parameters.options.timeout), /EG_ORCH_TIMEOUT_MS/);
  assert.equal(call.continueOnFail, true);
  assert.ok(connected('eg-01-inbound.json', 'Call Orchestrator', 'Parse Orchestrator Ack'));
  assert.ok(connected('eg-01-inbound.json', 'IF Ack Ok', 'IF Ack Accepted', 0));
  assert.ok(!connected('eg-01-inbound.json', 'IF Ack Accepted', 'Mark Processed Pending', 0));
  assert.ok(connected('eg-01-inbound.json', 'IF Ack Accepted', 'Mark Processed Pending', 1));
  assert.ok(connected('eg-01-inbound.json', 'IF Ack Ok', 'Retry Plan', 1));
});

test('EG · 07 recovers pending messages, heartbeats and caps its runtime', () => {
  const w = wf('eg-07-sweeper.json');
  assert.equal(w.settings.executionTimeout, 50);
  assert.ok(node('eg-07-sweeper.json', 'Get Recoverable'));
  assert.ok(connected('eg-07-sweeper.json', 'Every Minute', 'Get Recoverable'));
  assert.ok(connected('eg-07-sweeper.json', 'Every 5 Minutes', 'Get Conversations'));
  assert.match(js('eg-07-sweeper.json', 'Recover Plan'), /attempts >= 3/);
  assert.ok(connected('eg-07-sweeper.json', 'IF Recovery Exhausted', 'Mark Recovery Failed', 0));
  assert.ok(connected('eg-07-sweeper.json', 'IF Recovery Ok', 'Mark Recovery Done', 0));
  assert.ok(node('eg-07-sweeper.json', 'Heartbeat'));
  assert.ok(node('eg-07-sweeper.json', 'Digest Ops'));
});

test('EG · 02 keeps opt-out and human state when the confirmation send fails', () => {
  const src = js('eg-02-orchestrator.json', 'Finalize');
  assert.match(src, /mustPersist/);
  assert.match(src, /action === 'optout'/);
  assert.match(src, /action === 'human'/);
  assert.match(src, /built\.prevConv/);
});

test('Caddy only exposes the WAHA inbound webhook', () => {
  const caddy = fs.readFileSync(path.join(__dirname, '..', 'Caddyfile'), 'utf8');
  assert.match(caddy, /path \/webhook\/eg-\*/);
  assert.match(caddy, /not path \/webhook\/eg-inbound/);
  assert.match(caddy, /respond @internalWebhooks "Not found" 404/);
});

test('compose carries the pool, retention and alert variables', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  for (const v of ['DB_POSTGRESDB_POOL_SIZE', 'DB_POSTGRESDB_CONNECTION_TIMEOUT', 'EG_OPS_ALERT_URL', 'EG_OPS_HEARTBEAT_URL', 'EG_INTERNAL_TOKEN', 'EG_RETENTION_CLOSED_DAYS', 'EG_ORCH_TIMEOUT_MS']) {
    assert.match(yml, new RegExp(v), v);
  }
});

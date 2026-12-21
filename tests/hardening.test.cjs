// ============================================================================
//  Hardening regressions — one test per fix from the end-to-end review.
//  Wiring assertions read the generated workflows; behaviour assertions run
//  the pure libraries and the relevant Code nodes in a vm sandbox.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

require('../lib/util.cjs');
const EG = globalThis.EG;
const U = EG.util;
require('../lib/profile.cjs');
require('../lib/spam.cjs');
require('../lib/leadstate.cjs');
const S = EG.spam;
const L = EG.leadstate;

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

// Run a Code node the way n8n would: `$json` is the current item, `$input`
// is the current step's items, `$(name)` reaches completed nodes.
function runCode(file, name, ctx) {
  const c = ctx || {};
  const nodes = c.nodes || {};
  const sandbox = {
    $env: c.env || {},
    $execution: { id: 'exec-test' },
    console,
    $json: c.json || {},
    $: (n) => {
      const v = nodes[n];
      if (Array.isArray(v)) return { first: () => ({ json: v[0] || {} }), all: () => v.map((j) => ({ json: j })) };
      return { first: () => ({ json: v || {} }), all: () => [{ json: v || {} }] };
    },
    $input: {
      first: () => ({ json: (c.input && c.input[0]) || {} }),
      all: () => (c.input || []).map((j) => ({ json: j }))
    }
  };
  vm.createContext(sandbox);
  const code = '(function(){\n' + js(file, name) + '\n})()';
  return vm.runInContext(code, sandbox, { filename: name }).map((i) => i.json);
}

// ---- lib/util.cjs ----------------------------------------------------------
test('U.num: a string with no digits is not coerced to zero', () => {
  assert.equal(U.num('N/A', null), null);
  assert.equal(U.num('not available', 7), 7);
  assert.equal(U.num('abc', null), null);
  assert.equal(U.num('-', null), null);
  assert.equal(U.num('GPA 4.5', null), 4.5);
  assert.equal(U.num('6.5', null), 6.5);
  assert.equal(U.num('0', null), 0);
  assert.equal(U.num(0, null), 0);
  assert.equal(U.num('', null), null);
});

// ---- lib/spam.cjs ----------------------------------------------------------
test('a bare link is not treated as suspicious; link + signal still warns', () => {
  const link = S.rateDecision({ text: 'Here is my portfolio: https://example.com/portfolio', messages: [], nowMs: 1800000000000 });
  assert.equal(link.action, 'allow');
  assert.equal(link.score, 30);
  const warn = S.rateDecision({ text: 'check this https://x.example !!!', messages: [], nowMs: 1800000000000 });
  assert.equal(warn.action, 'warn');
  const block = S.rateDecision({ text: 'Earn money fast with crypto, click here https://scam.example', messages: [], nowMs: 1800000000000 });
  assert.equal(block.action, 'block');
});

// ---- lib/leadstate.cjs: model-extracted facts ------------------------------
test('model-extracted facts are tagged as model and never stored as confirmed', () => {
  const cands = L.fromExtraction({ fields: {
    hsc_year: { value: 2021, confidence: 0.9 },
    hsc_gpa: { value: 4.5, confidence: 0.9 },
    hsc_scale: { value: 5, confidence: 0.9 },
    full_name: { value: 'Rafiul Islam', confidence: 0.95 }
  } }, '');
  assert.ok(cands.length >= 2);
  for (const c of cands) assert.equal(c.source, 'model');
  const out = L.apply(L.empty(1700000000000), cands, { text: '' });
  assert.equal(out.state.fields.name.source, 'model');
  assert.equal(out.state.fields.name.confirmed, false);
  assert.equal(out.state.fields.hsc.source, 'model');
  assert.equal(out.state.fields.hsc.confirmed, false);
  assert.equal(L.hasValue(out.state, 'hsc'), true, 'still counts as answered');
});

test('a low-confidence model guess is dropped, not written to the profile', () => {
  const cands = L.fromExtraction({ fields: {
    hsc_year: { value: 2021, confidence: 0.5 },
    hsc_gpa: { value: 4.5, confidence: 0.5 },
    hsc_scale: { value: 5, confidence: 0.5 },
    full_name: { value: 'Rafiul Islam', confidence: 0.4 }
  } }, '');
  assert.equal(cands.length, 0);
});

test('a confident model correction can overwrite; a low-confidence one cannot', () => {
  const s = L.apply(L.empty(1), [{ field: 'name', value: 'Rahim', source: 'user_typed', confidence: 0.9 }], { text: 'Rahim' }).state;
  const low = L.apply(s, [{ field: 'name', value: 'Karim', source: 'model', confidence: 0.7 }], { text: 'actually Karim', corrections: [{ field: 'name' }] });
  assert.equal(low.state.fields.name.value, 'Rahim');
  assert.equal(low.state.fields.name.source, 'user_typed');
  assert.equal(low.conflicts.length, 1);
  const high = L.apply(s, [{ field: 'name', value: 'Karim', source: 'model', confidence: 0.9 }], { text: 'actually Karim', corrections: [{ field: 'name' }] });
  assert.equal(high.state.fields.name.value, 'Karim');
  assert.equal(high.state.fields.name.source, 'model');
  assert.equal(high.state.fields.name.confirmed, false);
  assert.equal(high.corrections.length, 1);
});

// ---- EG · 01 Inbound -------------------------------------------------------
test('EG · 01: a busy reply no longer spends a recovery attempt', () => {
  const nodes = { 'Build Batch': { rows: [{ message_id: 'w1', meta_json: '{}' }] } };
  const busy = runCode('eg-01-inbound.json', 'Retry Plan', { json: { ok: false, status: 'busy', error: '' }, nodes });
  assert.equal(busy.length, 0);
  const failed = runCode('eg-01-inbound.json', 'Retry Plan', { json: { ok: false, status: 'error', error: 'timeout' }, nodes });
  assert.equal(JSON.parse(failed[0].meta_json).recovery_attempts, 1);
});

test('EG · 01: takeover stores a pause even when the conversation row does not exist yet', () => {
  assert.ok(connected('eg-01-inbound.json', 'IF Takeover', 'Get Takeover Conversation'));
  assert.ok(connected('eg-01-inbound.json', 'IF Takeover Row Exists', 'Pause Chat', 0));
  assert.ok(connected('eg-01-inbound.json', 'IF Takeover Row Exists', 'Insert Takeover Conversation', 1));
  const pause = node('eg-01-inbound.json', 'Pause Chat').parameters.columns.value;
  assert.ok(/version/.test(String(pause.version)), 'pause must bump the CAS version');
  assert.match(js('eg-01-inbound.json', 'Takeover Plan'), /hasRow/);
});

// ---- EG · 02 Orchestrator --------------------------------------------------
test('EG · 02: the processing lease has its own TTL, long enough for a slow turn', () => {
  const init = js('eg-02-orchestrator.json', 'Init');
  assert.match(init, /leaseSeconds:\s*Number\(\$env\.EG_LEASE_TTL_SEC \|\| 180\)/);
  assert.ok(!/leaseSeconds:\s*Number\(\$env\.EG_ASSIGN_LOCK_TTL_SEC/.test(init));
});

test('EG · 02: the final save is version-gated and persistence writes cannot block each other', () => {
  const save = node('eg-02-orchestrator.json', 'Save Conversation Final');
  assert.equal(save.parameters.operation, 'update');
  assert.ok(save.parameters.filters.conditions.some((c) => c.keyName === 'version'));
  assert.equal(save.continueOnFail, true);
  assert.equal(node('eg-02-orchestrator.json', 'Save Student Final').continueOnFail, true);
  assert.equal(node('eg-02-orchestrator.json', 'Update Inbound Final').continueOnFail, true);
  assert.match(js('eg-02-orchestrator.json', 'Finalize'), /convVersionExpected/);
  assert.ok(connected('eg-02-orchestrator.json', 'Build Reply Payload', 'Recheck Pause'));
  assert.ok(connected('eg-02-orchestrator.json', 'Recheck Pause', 'Reply Gate'));
  assert.ok(connected('eg-02-orchestrator.json', 'Reply Gate', 'IF Silent'));
});

test('EG · 02: the pause re-check silences a reply when a takeover landed mid-turn', () => {
  const nodes = { 'Build Reply Payload': { payload: { chatId: 'c1', silent: false, category: 'engine' } } };
  const normal = runCode('eg-02-orchestrator.json', 'Reply Gate', { nodes, input: [{ conversation_id: 'c1', ai_paused: false, pause_reason: '' }] });
  assert.equal(normal[0].payload.silent, false);
  const taken = runCode('eg-02-orchestrator.json', 'Reply Gate', { nodes, input: [{ conversation_id: 'c1', ai_paused: true, pause_reason: 'human_takeover' }] });
  assert.equal(taken[0].payload.silent, true);
  const admin = runCode('eg-02-orchestrator.json', 'Reply Gate', { nodes, input: [{ conversation_id: 'c1', ai_paused: true, pause_reason: 'admin' }] });
  assert.equal(admin[0].payload.silent, true);
});

test('EG · 02: a spam stop marks the whole blocked burst, not only its newest message', () => {
  const conds = node('eg-02-orchestrator.json', 'Update Spam Status').parameters.filters.conditions;
  assert.ok(conds.some((c) => c.keyName === 'conversation_id'));
  assert.ok(conds.some((c) => c.keyName === 'created_ms' && c.condition === 'gte'));
  assert.ok(conds.some((c) => c.keyName === 'created_ms' && c.condition === 'lte'));
  assert.match(js('eg-02-orchestrator.json', 'Spam Plan'), /window_start_ms/);
  assert.match(js('eg-02-orchestrator.json', 'Spam Check'), /batchStart/);
});

// ---- EG · 03 Extract -------------------------------------------------------
test('EG · 03: model calls time out inside the orchestrator wait budget', () => {
  const call = node('eg-03-extract.json', 'LLM Call');
  const retry = node('eg-03-extract.json', 'LLM Retry');
  assert.equal(Number(call.parameters.options.timeout), 12000);
  assert.equal(Number(retry.parameters.options.timeout), 12000);
  assert.ok(!call.retryOnFail, 'EG 03 has its own repair retry; no second HTTP retry layer');
});

// ---- EG · 07 Sweeper -------------------------------------------------------
test('data-table reads honour their limits', () => {
  const recoverable = node('eg-07-sweeper.json', 'Get Recoverable').parameters;
  assert.equal(recoverable.returnAll, false);
  assert.equal(recoverable.limit, 10);
  const convs = node('eg-07-sweeper.json', 'Get Conversations').parameters;
  assert.equal(convs.returnAll, false);
  assert.equal(convs.limit, 200);
  const queued = node('eg-07-sweeper.json', 'Get Queued').parameters;
  assert.equal(queued.limit, 10);
});

test('EG · 07: one unassignable queued lead cannot starve the queue', () => {
  assert.ok(connected('eg-07-sweeper.json', 'Get Queued', 'Pick Queued'));
  assert.ok(connected('eg-07-sweeper.json', 'Pick Queued', 'IF Queued'));
  assert.match(js('eg-07-sweeper.json', 'Build Assign Call'), /\$\('Pick Queued'\)/);
  const picked = runCode('eg-07-sweeper.json', 'Pick Queued', { input: [{}, { assignment_id: 'a1', assigned_at_ms: 1 }, { assignment_id: 'a2', assigned_at_ms: 2 }] });
  assert.ok(['a1', 'a2'].includes(picked[0].assignment_id));
  const none = runCode('eg-07-sweeper.json', 'Pick Queued', { input: [{}] });
  assert.equal(none[0].assignment_id, undefined);
});

test('EG · 07: recovery does not burn an attempt while the processing lease is busy', () => {
  const nodes = { 'Recover Plan': { conversation_id: 'c1', max_created_ms: 5, meta_json: '{"recovery_attempts":1}', attempts: 1 } };
  const busy = runCode('eg-07-sweeper.json', 'Bump Recovery', { json: { ok: false, status: 'busy', error: '' }, nodes });
  assert.equal(busy.length, 0);
  const err = runCode('eg-07-sweeper.json', 'Bump Recovery', { json: { ok: false, status: 'error', error: 'timeout' }, nodes });
  assert.equal(JSON.parse(err[0].meta_json).recovery_attempts, 2);
});

test('EG · 07: turns follow message retention', () => {
  assert.ok(connected('eg-07-sweeper.json', 'Update Retention', 'Delete Old Turns'));
  assert.ok(connected('eg-07-sweeper.json', 'Delete Old Turns', 'Delete Old Conversations'));
  assert.equal(node('eg-07-sweeper.json', 'Delete Old Turns').parameters.dataTableId.value, 'eg_turns');
});

test('EG · 07: duty catch-up is marked done only after every call was acknowledged', () => {
  const ok = runCode('eg-07-sweeper.json', 'Parse Duty Ack', { input: [{ status: 'accepted' }, { status: 'duplicate' }] });
  assert.equal(ok[0].all_ok, true);
  const busy = runCode('eg-07-sweeper.json', 'Parse Duty Ack', { input: [{ status: 'accepted' }, { status: 'busy' }] });
  assert.equal(busy[0].all_ok, false);
  const failed = runCode('eg-07-sweeper.json', 'Parse Duty Ack', { input: [{ error: 'timeout' }] });
  assert.equal(failed[0].all_ok, false);
});

// ---- EG · 08 Ops -----------------------------------------------------------
test('EG · 08: alert de-duplication notifies on the first and every tenth occurrence', () => {
  const ev = { alert: 'EG 02 Orchestrator failed: boom', alert_key: 'k1', row: { message_id: 'err-1', meta_json: JSON.stringify({ alert_key: 'k1' }) } };
  const nodes = { 'Build Event': ev };
  const makePrior = (n) => Array.from({ length: n }, (_, i) => ({ message_id: 'p' + i, meta_json: JSON.stringify({ alert_key: 'k1' }) }));
  const first = runCode('eg-08-ops.json', 'Alert Plan', { nodes, input: [] });
  assert.equal(first[0].notify, true);
  assert.equal(first[0].alert, 'EG 02 Orchestrator failed: boom');
  const second = runCode('eg-08-ops.json', 'Alert Plan', { nodes, input: makePrior(1) });
  assert.equal(second[0].notify, false);
  const tenth = runCode('eg-08-ops.json', 'Alert Plan', { nodes, input: makePrior(9) });
  assert.equal(tenth[0].notify, true);
  assert.match(tenth[0].alert, /\[x9 suppressed\]/);
  const other = runCode('eg-08-ops.json', 'Alert Plan', { nodes, input: [{ message_id: 'q1', meta_json: JSON.stringify({ alert_key: 'other' }) }] });
  assert.equal(other[0].notify, true);
});

// ---- EG · 09 Admin ---------------------------------------------------------
test('admin portal_sync reads the assigned status the assign workflow writes', () => {
  const conds = node('eg-09-admin.json', 'Get Portal Assignment').parameters.filters.conditions;
  assert.ok(conds.some((c) => c.keyName === 'status' && c.keyValue === 'assigned'));
  assert.ok(!conds.some((c) => c.keyValue === 'active'));
});

// ---- incoming-call feature removed -----------------------------------------
test('the call auto-decline feature is gone from EG · 01, the WAHA hook and lib', () => {
  const w = wf('eg-01-inbound.json');
  const removed = ['IF Call', 'Get Call Student', 'Get Call Counselor', 'Build Call Reply', 'IF Call Dry',
    'Call Dry Run', 'Reject Call', 'Check Reject', 'Send Call Reply', 'Check Call Send', 'Call Result',
    'Log Call In', 'Log Call Reply'];
  for (const n of removed) assert.ok(!w.nodes.some((x) => x.name === n), `node ${n} must be removed`);
  assert.ok(!w.connections['Init'].main[0].some((c) => c.node === 'IF Call'));
  assert.ok(!/call\.received|EG\.calls/.test(js('eg-01-inbound.json', 'Init')), 'Init must not branch on call events');
  const init = runCode('eg-01-inbound.json', 'Init', {
    env: { WEBHOOK_SHARED_SECRET: 's3cret' },
    json: { headers: { 'x-eg-token': 's3cret' }, body: { event: 'call.received', payload: { id: 'CALL1', from: '880170009401@c.us' } } }
  });
  assert.equal(init.length, 0, 'a call event must be ignored, not answered');
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  const m = compose.match(/WHATSAPP_HOOK_EVENTS:\s*(\S+)/);
  assert.ok(m, 'WHATSAPP_HOOK_EVENTS present');
  assert.ok(!/call\.received/.test(m[1]), 'WAHA must not post call.received any more');
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'lib', 'calls.cjs')), 'lib/calls.cjs is removed');
});

// ---- execution data --------------------------------------------------------
test('successful executions are not saved for any workflow', () => {
  for (const f of fs.readdirSync(WF_DIR).filter((x) => x.endsWith('.json'))) {
    assert.equal(wf(f).settings.saveDataSuccessExecution, 'none', f);
  }
});

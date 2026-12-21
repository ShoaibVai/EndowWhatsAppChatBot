// ============================================================================
//  Phase 2 — persist-first inbound + burst debouncer.
//
//  The promise: three messages typed within one second are all stored, are
//  concatenated into ONE orchestrator turn, and none is dropped.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'eg-01-inbound.json'), 'utf8'));

function node(name) {
  const n = WF.nodes.find((x) => x.name === name);
  assert.ok(n, `missing node ${name}`);
  return n;
}
function js(name) {
  return node(name).parameters.jsCode || '';
}

// Run Build Batch as n8n would: Debounce Plan is a completed node, the current
// step receives the pending rows from Get Pending Messages.
function buildBatch(plan, rows) {
  const sandbox = {
    $env: {},
    $execution: { id: 'exec-test' },
    $: (name) => ({ first: () => ({ json: name === 'Debounce Plan' ? plan : {} }), all: () => [] }),
    $input: { all: () => rows.map((r) => ({ json: r })) },
    console
  };
  vm.createContext(sandbox);
  const code = '(function(){\n' + node('Build Batch').parameters.jsCode + '\n})()';
  return vm.runInContext(code, sandbox, { filename: 'Build Batch' })[0].json;
}

const NOW = 1_700_000_000_000;

function row(id, text, createdAt, status = 'pending_process') {
  return { message_id: id, conversation_id: 'c1', body: text, created_ms: createdAt, status, wa_timestamp_ms: createdAt };
}

test('three messages in one second become one concatenated turn', () => {
  const plan = { chatId: 'c1', waId: 'w3', text: 'third', ts: NOW, windowStart: NOW - 60000 };
  const rows = [
    row('w1', 'I want to study', NOW - 900),
    row('w2', 'in South Korea', NOW - 500),
    row('w3', 'for a masters', NOW - 100)
  ];
  const out = buildBatch(plan, rows);
  assert.equal(out.skip, false);
  assert.equal(out.text, 'I want to study\nin South Korea\nfor a masters');
  assert.deepEqual(out.message_ids, ['w1', 'w2', 'w3']);
  assert.equal(out.waId, 'w3');
});

test('an older execution buffers itself instead of replying twice', () => {
  const plan = { chatId: 'c1', waId: 'w1', text: 'first', ts: NOW, windowStart: NOW - 60000 };
  const rows = [row('w1', 'first', NOW - 900), row('w2', 'second', NOW - 500)];
  const out = buildBatch(plan, rows);
  assert.equal(out.skip, true);
  assert.equal(out.buffered, true);
  assert.equal(out.newest, 'w2');
});

test('a buffered message is still concatenated by the newest turn', () => {
  const plan = { chatId: 'c1', waId: 'w3', text: 'third', ts: NOW, windowStart: NOW - 60000 };
  const rows = [row('w1', 'one', NOW - 900, 'buffered'), row('w2', 'two', NOW - 500, 'buffered'), row('w3', 'three', NOW - 100)];
  const out = buildBatch(plan, rows);
  assert.equal(out.skip, false);
  assert.equal(out.text, 'one\ntwo\nthree');
  assert.equal(out.message_ids.length, 3, 'zero dropped');
});

test('already processed rows are not replayed', () => {
  const plan = { chatId: 'c1', waId: 'w3', text: 'third', ts: NOW, windowStart: NOW - 60000 };
  const rows = [row('w1', 'one', NOW - 900, 'processed'), row('w3', 'three', NOW - 100)];
  const out = buildBatch(plan, rows);
  assert.deepEqual(out.message_ids, ['w3']);
  assert.equal(out.text, 'three');
});

test('the workflow persists before it waits and marks the batch processed', () => {
  assert.ok(node('Persist Inbound'));
  assert.equal(node('Persist Inbound').type, 'n8n-nodes-base.dataTable');
  assert.ok(node('Wait Debounce'));
  assert.ok(node('Get Pending Messages'));
  assert.ok(node('Mark Buffered'));
  assert.ok(node('Mark Processed Pending'));
  assert.ok(node('Mark Processed Buffered'));
  const wait = node('Wait Debounce').parameters.amount;
  assert.match(String(wait), /debounceSec/);
  // The debounce is 3.5 s by default, read from EG_DEBOUNCE_MS.
  assert.match(js('Debounce Plan'), /EG_DEBOUNCE_MS/);
  assert.match(js('Debounce Plan'), /3500/);
});

test('presence is gated and can be disabled without blocking replies', () => {
  assert.ok(node('IF Presence'));
  const expr = String(node('IF Presence').parameters.conditions.conditions[0].leftValue);
  assert.match(expr, /EG_WAHA_PRESENCE_ENABLED/);
});

test('quietHours wraps midnight in Dhaka time', () => {
  const U = require('../lib/util.cjs');
  // 2026-01-01T15:00Z = 21:00 Dhaka → outside 22:00–09:00.
  assert.equal(U.quietHours(Date.parse('2026-01-01T15:00:00Z'), 22, 9, 360), false);
  // 16:30Z = 22:30 Dhaka → quiet.
  assert.equal(U.quietHours(Date.parse('2026-01-01T16:30:00Z'), 22, 9, 360), true);
  // 02:00Z = 08:00 Dhaka → quiet (before 09:00).
  assert.equal(U.quietHours(Date.parse('2026-01-01T02:00:00Z'), 22, 9, 360), true);
  // 04:00Z = 10:00 Dhaka → not quiet.
  assert.equal(U.quietHours(Date.parse('2026-01-01T04:00:00Z'), 22, 9, 360), false);
});

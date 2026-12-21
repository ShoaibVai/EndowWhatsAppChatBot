// ============================================================================
//  Feature 4 — incremental lead updates.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../lib/util.cjs');
const L = require('../lib/leadforward.cjs');

const WF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'eg-10-leadsync.json'), 'utf8'));

function node(name) {
  const n = WF.nodes.find((x) => x.name === name);
  assert.ok(n, `missing node ${name}`);
  return n;
}
function connected(from, to, out = 0) {
  const c = WF.connections[from];
  return !!(c && c.main && c.main[out] && c.main[out].some((x) => x.node === to));
}

function payload(extra) {
  return Object.assign({
    reference: 'EG-TEST',
    full_name: 'Rahim',
    phone_normalized: '8801700000000',
    interest: "Master's degree · Computer Science",
    notes: 'WhatsApp lead',
    collected_at: '2026-11-30T01:00:00.000Z',
    meta: {
      collected_at: '2026-11-30T01:00:00.000Z',
      shortlist: [{ university: 'Alpha', score: 90 }],
      handoff_brief: 'Name: Rahim'
    }
  }, extra || {});
}

test('collected_at, shortlist and handoff brief do not count as a change', () => {
  const a = payload();
  const b = payload();
  b.meta.collected_at = '2026-11-30T09:00:00.000Z';
  b.collected_at = '2026-11-30T09:00:00.000Z';
  b.meta.shortlist = [{ university: 'Beta', score: 80 }];
  b.meta.handoff_brief = 'Name: Rahim (updated)';
  assert.equal(L.contentHash(a), L.contentHash(b));
  assert.equal(L.isSameEnquiry(JSON.stringify(a), b), true);
});

test('a real profile change produces a different fingerprint', () => {
  const a = payload();
  const b = payload({ notes: 'WhatsApp lead\nEducation: GPA 3.9/4' });
  assert.notEqual(L.contentHash(a), L.contentHash(b));
  assert.equal(L.isSameEnquiry(a, b), false);
});

test('the receiver updated flag is surfaced', () => {
  const r = L.classifyResponse({ status: 200, body: { duplicate: true, updated: true } });
  assert.equal(r.outcome, 'duplicate');
  assert.equal(r.updated, true);
});

test('the idempotency key is stable for retries and changes with content', () => {
  const a = payload();
  const b = payload();
  b.meta.collected_at = '2026-11-30T10:00:00.000Z';
  b.collected_at = '2026-11-30T10:00:00.000Z';
  b.meta.shortlist = [{ university: 'Zeta', score: 1 }];
  assert.equal(L.idempotencyKey(a), L.idempotencyKey(b));
  const c = payload({ notes: 'WhatsApp lead\nEducation: GPA 3.9/4' });
  assert.notEqual(L.idempotencyKey(a), L.idempotencyKey(c));
});

test('EG · 10 compares content before declaring a duplicate', () => {
  assert.ok(node('Compare Existing'));
  assert.ok(connected('Check Existing', 'Compare Existing'));
  assert.ok(connected('Compare Existing', 'IF Already Sent'));
  assert.match(node('Compare Existing').parameters.jsCode, /isSameEnquiry/);
  assert.match(String(node('IF Already Sent').parameters.conditions.conditions[0].leftValue), /\$json\.same/);
  // A changed lead falls through to the send path.
  assert.ok(connected('IF Already Sent', 'Build Sync Row', 1));
  assert.match(node('Finalize Result').parameters.jsCode, /updated: result\.updated === true/);
});

test('later turns after the summary forward an update action', () => {
  const orch = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'eg-02-orchestrator.json'), 'utf8'));
  const build = orch.nodes.find((x) => x.name === 'Build Lead Sync');
  assert.ok(build, 'missing Build Lead Sync');
  const src = build.parameters.jsCode;
  assert.match(src, /alreadyLead/);
  assert.match(src, /'final,update'/);
  assert.match(src, /student\.assignment_status/);
  assert.match(src, /action === 'update' \? 'orchestrator_update'/);
});

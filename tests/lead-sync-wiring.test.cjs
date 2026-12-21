// ============================================================================
//  Wiring contract: the orchestrator's conversation path must reach the lead
//  sync branch on the summary turn.
//
//  Regression: `Turn` maps the engine's `final` turn to `decision.action =
//  "evaluate"` (the summary is composed in the evaluate branch) and keeps the
//  turn kind in `decision.reason`. `Build Lead Sync` used to read only
//  `Finalize.action`, so `shouldForward({ action: "evaluate" })` rejected every
//  conversational lead — only the direct `/webhook/eg-lead-sync` call worked.
//  A dry-run conversation on the VPS exposed it: eg_students and
//  eg_conversations were written, eg_lead_sync stayed empty.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../lib/util.cjs');
const LF = require('../lib/leadforward.cjs');

const WORKFLOW = path.join(__dirname, '..', 'n8n', 'workflows', 'eg-02-orchestrator.json');
const orchestrator = JSON.parse(fs.readFileSync(WORKFLOW, 'utf8'));

function nodeCode(name) {
  const node = orchestrator.nodes.find((n) => n.name === name);
  assert.ok(node, `node ${name} is missing from eg-02-orchestrator.json`);
  return node.parameters.jsCode || '';
}

test('Finalize publishes the engine turn kind next to the mapped action', () => {
  const code = nodeCode('Finalize');
  assert.match(code, /action:\s*built\.decision\s*\?\s*built\.decision\.action/, 'Finalize must still emit the mapped action');
  assert.match(code, /reason:\s*built\.decision\s*\?\s*built\.decision\.reason/, 'Finalize must emit decision.reason for the lead-sync gate');
});

test('Build Lead Sync gates on the turn kind, not the mapped action', () => {
  const code = nodeCode('Build Lead Sync');
  assert.match(code, /f\.reason\s*\|\|\s*f\.action/, 'lead sync must prefer Finalize.reason over the mapped action');
});

test('a summary turn forwards while non-summary turns do not', () => {
  const student = { full_name: 'Nusrat Jahan', phone: '+8801700005555', wa_chat_id: '8801700005555@c.us' };
  const summaryAction = 'final'; // what the fixed node resolves from reason
  const askAction = 'ask';       // what it resolves for a normal question turn

  assert.deepEqual(
    LF.shouldForward({ enabled: true, actions: ['final'], action: summaryAction, student }),
    { ok: true, reason: 'ok' }
  );
  assert.equal(
    LF.shouldForward({ enabled: true, actions: ['final'], action: askAction, student }).ok,
    false
  );
  // The pre-fix value must stay rejected: 'evaluate' is the mapped action, not
  // the turn kind, and accepting it would forward on any evaluate turn.
  assert.equal(
    LF.shouldForward({ enabled: true, actions: ['final'], action: 'evaluate', student }).ok,
    false
  );
});

test('Turn keeps the engine turn kind in decision.reason', () => {
  const code = nodeCode('Turn');
  assert.match(code, /reason:\s*turn\.reason\s*\|\|\s*turn\.action/, 'Turn must prefer the turn subtype and fall back to turn.action');
  assert.match(code, /action:\s*turn\.action === 'final' \? 'evaluate'/, 'Turn still maps final to evaluate');
});

test('an over-30 summary skips assignment and lead sync', () => {
  assert.ok(orchestrator.nodes.some((n) => n.name === 'IF Over Age'), 'IF Over Age node is missing');
  const fromEligibility = orchestrator.connections['Parse Eligibility'].main[0].map((c) => c.node);
  assert.ok(fromEligibility.indexOf('IF Over Age') > -1, 'eligibility must be checked for age before assignment');
  const overTrue = orchestrator.connections['IF Over Age'].main[0].map((c) => c.node);
  assert.ok(overTrue.indexOf('Build Reply Payload') > -1, 'the over-age branch must skip Assign Eval');
  const overFalse = orchestrator.connections['IF Over Age'].main[1].map((c) => c.node);
  assert.ok(overFalse.indexOf('Assign Eval') > -1, 'the under-limit branch must still assign');
  assert.match(nodeCode('Build Lead Sync'), /eligibility:\s*el/, 'lead sync must receive the eligibility reasons');
  assert.match(nodeCode('Build Reply Payload'), /ageOver/, 'the summary must know the lead was age-gated');
});

test('an age-declined conversation stays silent on later inbound messages', () => {
  const code = nodeCode('Paused Handle');
  assert.match(code, /pause_reason === 'not_eligible'/, 'Paused Handle must short-circuit an age-declined chat');
  const silent = code.indexOf("action: 'silent'");
  assert.ok(silent > -1, 'the short-circuit must return the silent action');
  assert.ok(code.indexOf('counselor is handling this chat') > silent, 'the language reply must come after the guard');
});

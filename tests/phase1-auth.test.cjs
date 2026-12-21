// ============================================================================
//  Phase 1 hardening — every webhook Init/Auth node must fail closed.
//
//  The regression this locks down: `const authorized = !expected || got ===
//  expected` treated an unset secret as "authorized". An empty .env exposed
//  the whole pipeline to anyone who could reach the webhook.
//
//  Each node is executed in a vm sandbox with the same globals n8n provides.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

require('../lib/util.cjs');

const WF_DIR = path.join(__dirname, '..', 'n8n', 'workflows');
const SHARED = 'correct-shared-secret';
const ADMIN = 'correct-admin-token';

function load(file) {
  return JSON.parse(fs.readFileSync(path.join(WF_DIR, file), 'utf8'));
}

function runNode(file, nodeName, env, headers, body) {
  const wf = load(file);
  const node = wf.nodes.find((n) => n.name === nodeName);
  assert.ok(node, `${file}: node ${nodeName} not found`);
  assert.strictEqual(node.type, 'n8n-nodes-base.code');
  const sandbox = {
    $env: env,
    $json: { headers, body: body || {} },
    $execution: { id: 'test-exec' },
    $: () => ({ first: () => ({ json: {} }), all: () => [] }),
    $input: { all: () => [] },
    console
  };
  vm.createContext(sandbox);
  return vm.runInContext('(function(){\n' + node.parameters.jsCode + '\n})()', sandbox, { filename: `${file}:${nodeName}` });
}

function authorized(items) {
  if (!Array.isArray(items) || !items.length) return false;
  const j = items[0].json || {};
  if (j.authorized === false) return false;
  if (j.ok === false) return false;
  return true;
}

const BODY = {
  inbound: { event: 'message', payload: { from: '8801700000000@c.us', body: 'hello', id: 'wamid.1', timestamp: 1 } },
  orchestrator: { chatId: '8801700000000@c.us', text: 'hello', waId: 'wamid.1' },
  extract: { chatId: 'c1', message: 'hello', student: {} },
  eligibility: { student: {}, program_id: 'BACHELOR' },
  assign: { student_id: 'c1', conversation_id: 'c1', program: 'BACHELOR' },
  reply: { chatId: 'c1', reply_text: 'hello', student: {} },
  leadsync: { student: {}, conversation: {} },
  admin: { command: 'status', chatId: 'c1' },
  sheetsync: {},
  setup: {}
};

const CASES = [
  { file: 'eg-00-setup.json', node: 'Setup Auth', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.setup },
  { file: 'eg-01-inbound.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.inbound },
  { file: 'eg-02-orchestrator.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.orchestrator },
  { file: 'eg-03-extract.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.extract },
  { file: 'eg-04-eligibility.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.eligibility },
  { file: 'eg-05-assign.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.assign },
  { file: 'eg-06-reply.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.reply },
  { file: 'eg-10-leadsync.json', node: 'Init', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.leadsync },
  { file: 'eg-11-sheetsync.json', node: 'Sync Auth', envVar: 'WEBHOOK_SHARED_SECRET', header: 'x-eg-token', body: BODY.sheetsync },
  { file: 'eg-09-admin.json', node: 'Init', envVar: 'EG_ADMIN_TOKEN', header: 'x-eg-admin-token', body: BODY.admin }
];

for (const c of CASES) {
  test(`${c.file} ${c.node}: unset secret rejects every request`, () => {
    const env = { WEBHOOK_SHARED_SECRET: '', EG_ADMIN_TOKEN: '' };
    const out = runNode(c.file, c.node, env, { [c.header]: 'anything' }, c.body);
    assert.equal(authorized(out), false);
  });

  test(`${c.file} ${c.node}: wrong secret rejects`, () => {
    const env = { WEBHOOK_SHARED_SECRET: SHARED, EG_ADMIN_TOKEN: ADMIN };
    const out = runNode(c.file, c.node, env, { [c.header]: 'wrong-secret' }, c.body);
    assert.equal(authorized(out), false);
  });

  test(`${c.file} ${c.node}: missing header rejects`, () => {
    const env = { WEBHOOK_SHARED_SECRET: SHARED, EG_ADMIN_TOKEN: ADMIN };
    const out = runNode(c.file, c.node, env, {}, c.body);
    assert.equal(authorized(out), false);
  });

  test(`${c.file} ${c.node}: correct secret authorizes`, () => {
    const env = { WEBHOOK_SHARED_SECRET: SHARED, EG_ADMIN_TOKEN: ADMIN };
    const expected = c.envVar === 'EG_ADMIN_TOKEN' ? ADMIN : SHARED;
    const out = runNode(c.file, c.node, env, { [c.header]: expected }, c.body);
    assert.equal(authorized(out), true);
  });
}

test('safeEqual compares without an early exit and handles lengths', () => {
  const U = require('../lib/util.cjs');
  assert.equal(U.safeEqual('abc', 'abc'), true);
  assert.equal(U.safeEqual('abc', 'abd'), false);
  assert.equal(U.safeEqual('abc', 'ab'), false);
  assert.equal(U.safeEqual('', ''), true);
  assert.equal(U.safeEqual(null, ''), true);
  assert.equal(U.safeEqual('a'.repeat(500), 'a'.repeat(499) + 'b'), false);
});

test('MAX_QUESTIONS_DEFAULT is three (max 3 bundled questions), and both workflows read it', () => {
  const U = require('../lib/util.cjs');
  assert.equal(U.MAX_QUESTIONS_DEFAULT, 3);
  const orch = load('eg-02-orchestrator.json').nodes.find((n) => n.name === 'Init');
  const reply = load('eg-06-reply.json').nodes.find((n) => n.name === 'Init');
  assert.match(orch.parameters.jsCode, /EG_MAX_QUESTIONS_PER_MESSAGE \|\| EG\.util\.MAX_QUESTIONS_DEFAULT/);
  assert.match(reply.parameters.jsCode, /EG_MAX_QUESTIONS_PER_MESSAGE \|\| EG\.util\.MAX_QUESTIONS_DEFAULT/);
});

// ============================================================================
//  Feature 5 — the assigned counselor receives a WhatsApp brief.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
require('../lib/util.cjs');
const N = require('../lib/notify.cjs');

const WF_DIR = path.join(__dirname, '..', 'n8n', 'workflows');
function wf(name) {
  return JSON.parse(fs.readFileSync(path.join(WF_DIR, name), 'utf8'));
}
function node(file, name) {
  const n = wf(file).nodes.find((x) => x.name === name);
  assert.ok(n, `${file}: missing ${name}`);
  return n;
}
function connected(file, from, to, out = 0) {
  const c = wf(file).connections[from];
  return !!(c && c.main && c.main[out] && c.main[out].some((x) => x.node === to));
}

test('counselor chat ids accept the common phone spellings', () => {
  assert.equal(N.chatIdFor({ wa_number: '01712345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ phone: '8801712345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ phone: '+880 1712-345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ phone: '008801712345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ wa_number: '8801712345678@c.us' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({}), '');
});

test('the brief uses verified facts and never promises admission', () => {
  const text = N.brief({
    student: {
      full_name: 'Rahim Uddin', target_program: 'MASTER', programme_field: 'Computer Science',
      target_intake: '2026-09', phone: '+8801700000000', highest_education: 'Bachelor',
      gpa: 3.4, gpa_scale: 4, english_test: 'IELTS', english_score: 6.5,
      eligibility_status: 'Potentially Eligible'
    },
    conversation: { conversation_id: '8801700000000@c.us' },
    assignment: { assignment_id: 'ASG-1', status: 'assigned', program: 'MASTER' },
    counselor: { name: 'Mina' }
  });
  assert.match(text, /Rahim Uddin/);
  assert.match(text, /Computer Science/);
  assert.match(text, /GPA 3.4\/4/);
  assert.match(text, /Potentially Eligible/);
  assert.match(text, /ASG-1/);
  assert.doesNotMatch(text, /admitted|guaranteed|visa approved|scholarship approved/i);
});

test('only an assigned row with a counselor number is notified', () => {
  const base = { assignment: { assignment_id: 'A1', status: 'assigned' }, counselor: { phone: '01712345678' } };
  assert.equal(N.shouldSend(base).ok, true);
  assert.equal(N.shouldSend(Object.assign({}, base, { enabled: false })).reason, 'disabled');
  assert.equal(N.shouldSend(Object.assign({}, base, { assignment: { assignment_id: 'A1', status: 'queued' } })).reason, 'not_assigned');
  assert.equal(N.shouldSend(Object.assign({}, base, { counselor: {} })).reason, 'no_counselor_number');
  assert.equal(N.shouldSend({ assignment: {}, counselor: { phone: '01712345678' } }).reason, 'no_assignment');
});

test('the stable notice id prevents duplicate notifications', () => {
  assert.equal(N.messageId({ assignment_id: 'ASG-9' }), 'counselor-notify-ASG-9');
});

test('EG · 13 exists, fails closed and sends through WAHA', () => {
  assert.ok(node('eg-13-counselor-notify.json', 'Counselor Notify Webhook'));
  assert.ok(connected('eg-13-counselor-notify.json', 'Init', 'IF Authorized'));
  assert.ok(connected('eg-13-counselor-notify.json', 'IF Notice Ready', 'Get Prior Notice', 0));
  assert.ok(connected('eg-13-counselor-notify.json', 'IF Notice New', 'IF Notice Dry Run', 0));
  assert.ok(connected('eg-13-counselor-notify.json', 'IF Notice Dry Run', 'Notice Dry Run', 0));
  assert.ok(connected('eg-13-counselor-notify.json', 'IF Notice Dry Run', 'Send Counselor Text', 1));
  assert.ok(connected('eg-13-counselor-notify.json', 'Notice Dry Run', 'Check Notice Send'));
  assert.ok(connected('eg-13-counselor-notify.json', 'Send Counselor Text', 'Check Notice Send'));
  assert.ok(connected('eg-13-counselor-notify.json', 'Check Notice Send', 'Log Notice'));
  const url = node('eg-13-counselor-notify.json', 'Send Counselor Text').parameters.url;
  assert.match(String(url), /api\/sendText/);
  assert.equal(node('eg-13-counselor-notify.json', 'Log Notice').parameters.columns.value.message_id, '={{ $json.row.message_id }}');
});

test('EG · 13 Init is fail-closed', () => {
  const code = node('eg-13-counselor-notify.json', 'Init').parameters.jsCode;
  function run(env, headers) {
    const sandbox = {
      $env: env,
      $json: { headers, body: { assignment_id: 'A1' } },
      $execution: { id: 't' },
      $: () => ({ first: () => ({ json: {} }), all: () => [] }),
      $input: { all: () => [] },
      console
    };
    vm.createContext(sandbox);
    return vm.runInContext('(function(){\n' + code + '\n})()', sandbox)[0].json;
  }
  assert.equal(run({ WEBHOOK_SHARED_SECRET: '' }, { 'x-eg-token': 'x' }).authorized, false);
  assert.equal(run({ WEBHOOK_SHARED_SECRET: 's' }, { 'x-eg-token': 'no' }).authorized, false);
  assert.equal(run({ WEBHOOK_SHARED_SECRET: 's' }, { 'x-eg-token': 's' }).authorized, true);
});

test('assignment callers notify the counselor after releasing/updating', () => {
  assert.ok(connected('eg-05-assign.json', 'Release Assigned', 'Notify Counselor'));
  assert.ok(connected('eg-05-assign.json', 'Notify Counselor', 'Assigned Out'));
  assert.match(String(node('eg-05-assign.json', 'Notify Counselor').parameters.url), /eg-counselor-notify/);
  assert.ok(connected('eg-09-admin.json', 'Update Conversation Admin', 'Notify Admin Counselor'));
  assert.ok(connected('eg-09-admin.json', 'Notify Admin Counselor', 'Assign Out'));
  assert.match(String(node('eg-09-admin.json', 'Notify Admin Counselor').parameters.url), /eg-counselor-notify/);
});

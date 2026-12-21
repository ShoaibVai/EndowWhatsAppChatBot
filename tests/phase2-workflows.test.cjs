// ============================================================================
//  Phase 2 — workflow wiring contracts.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
require('../lib/util.cjs');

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
function run(file, name, env, headers, body) {
  const sandbox = {
    $env: env,
    $json: { headers, body: body || {} },
    $execution: { id: 'test' },
    $: () => ({ first: () => ({ json: {} }), all: () => [] }),
    $input: { all: () => [] },
    console
  };
  vm.createContext(sandbox);
  return vm.runInContext('(function(){\n' + js(file, name) + '\n})()', sandbox, { filename: name });
}

test('standalone EG · 12 Media is retired and folded into EG · 01 -> EG · 02', () => {
  assert.equal(fs.existsSync(path.join(WF_DIR, 'eg-12-media.json')), false);
  const url = node('eg-01-inbound.json', 'Call Orchestrator Media').parameters.url;
  assert.match(String(url), /eg-orchestrator/);
  assert.ok(connected('eg-01-inbound.json', 'Log Media', 'Call Orchestrator Media'));
  const planSrc = js('eg-01-inbound.json', 'Media Plan');
  assert.match(planSrc, /EG_MEDIA_AI_ENABLED/);
  assert.match(planSrc, /persisted:\s*true/);
});

test('EG · 02 Pre-Parse skips LLM extraction on media without caption and removes Jev nodes', () => {
  assert.ok(!wf('eg-02-orchestrator.json').nodes.some((n) => /Jev/.test(n.name)));
  assert.ok(node('eg-02-orchestrator.json', 'Pre-Parse'));
  assert.ok(node('eg-02-orchestrator.json', 'IF Needs LLM'));
  assert.ok(connected('eg-02-orchestrator.json', 'IF Needs LLM', 'Extract Call', 0));
  assert.ok(connected('eg-02-orchestrator.json', 'IF Needs LLM', 'Get Question Templates', 1));
  assert.match(js('eg-02-orchestrator.json', 'Pre-Parse'), /media_no_caption/);
});

test('EG · 09 exposes portal_sync and posts to the lead workflow', () => {
  assert.ok(node('eg-09-admin.json', 'IF Portal Sync'));
  assert.ok(connected('eg-09-admin.json', 'IF Assign', 'IF Portal Sync', 1));
  assert.ok(connected('eg-09-admin.json', 'IF Portal Sync', 'Get Portal Student', 0));
  assert.ok(connected('eg-09-admin.json', 'Build Portal Payload', 'Post Portal Sync'));
  const url = node('eg-09-admin.json', 'Post Portal Sync').parameters.url;
  assert.match(String(url), /eg-lead-sync/);
  assert.match(js('eg-09-admin.json', 'Build Portal Payload'), /student_not_found/);
});

test('EG · 04 loads the sheet mirror and attaches a deterministic shortlist', () => {
  assert.ok(node('eg-04-eligibility.json', 'Get Universities'));
  assert.ok(connected('eg-04-eligibility.json', 'Get Requirements', 'Get Universities'));
  assert.ok(connected('eg-04-eligibility.json', 'Get Universities', 'Evaluate'));
  const src = js('eg-04-eligibility.json', 'Evaluate');
  assert.match(src, /EG\.matcher\.shortlist/);
  assert.match(src, /EG_FX_BDT_PER_KRW/);
});

test('EG · 10 sends the shortlist and the handoff brief to the CRM', () => {
  const src = js('eg-10-leadsync.json', 'Build Payload');
  assert.match(src, /shortlist: \(it\.eligibility && it\.eligibility\.shortlist\)/);
  const L = require('../lib/leadforward.cjs');
  const prepared = L.prepare({
    student: {
      student_id: 's1', wa_chat_id: 'c1', full_name: 'Rahim', target_program: 'MASTER',
      programme_field: 'Computer Science', highest_education: 'Bachelor', gpa: 3.4,
      gpa_scale: 4, english_test: 'IELTS', english_score: 6.5, target_intake: '2026-09',
      phone: '8801700000000'
    },
    conversation: { conversation_id: 'c1', language: 'en', state: 'assigned' },
    eligibility: { category: 'Potentially Eligible', shortlist: [{ university_name: 'Alpha', score: 90, tuition: { bdt_min: 300000 } }] },
    assignment: { assignment_id: 'a1', status: 'assigned', counselor_id: 'C1' },
    counselor: { name: 'Nusrat' },
    options: {
      nowMs: Date.parse('2026-11-30T00:00:00Z'),
      sourceRef: 'whatsapp',
      token: 'tok',
      includeMeta: true,
      shortlist: [{ university_name: 'Alpha', score: 90, tuition: { bdt_min: 300000 } }]
    }
  });
  assert.equal(prepared.validation.ok, true, JSON.stringify(prepared.validation.errors));
  assert.equal(prepared.payload.meta.shortlist[0].university, 'Alpha');
  assert.match(prepared.payload.meta.handoff_brief, /Name: Rahim/);
  assert.match(prepared.payload.meta.handoff_brief, /Shortlist: Alpha/);
});

test('EG · 11 snapshots before upsert and posts a daily diff digest', () => {
  assert.ok(node('eg-11-sheetsync.json', 'Get Previous Universities'));
  assert.ok(connected('eg-11-sheetsync.json', 'Get Previous Universities', 'IF Sheet Configured'));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Sheet Configured', 'Fetch KLP EAP'));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Sheet Configured', 'Fetch Bachelors'));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Sheet Configured', 'Fetch Masters'));
  assert.ok(connected('eg-11-sheetsync.json', 'Fetch KLP EAP', 'Merge Sheets'));
  assert.ok(connected('eg-11-sheetsync.json', 'Merge Sheets', 'Parse & Format'));
  assert.ok(connected('eg-11-sheetsync.json', 'Sync Summary', 'Build Sheet Digest'));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Digest Ops', 'Post Sheet Digest'));
  assert.ok(connected('eg-11-sheetsync.json', 'Post Sheet Digest', 'Sync Out'));
  assert.ok(connected('eg-11-sheetsync.json', 'IF Digest Ops', 'Sync Out', 1));
  const src = js('eg-11-sheetsync.json', 'Build Sheet Digest');
  assert.match(src, /Added:/);
  assert.match(src, /Removed:/);
  assert.match(src, /Changed:/);
});

test('EG · 07 runs WAHA health under Every 5 Minutes and respects quiet hours', () => {
  assert.ok(!wf('eg-07-sweeper.json').nodes.some((n) => n.name === 'WAHA Health Schedule'));
  assert.equal(node('eg-07-sweeper.json', 'Every 5 Minutes').parameters.rule.interval[0].minutesInterval, 5);
  assert.ok(connected('eg-07-sweeper.json', 'Every 5 Minutes', 'WAHA Health'));
  assert.ok(connected('eg-07-sweeper.json', 'Build WAHA Health', 'IF WAHA Down'));
  assert.ok(connected('eg-07-sweeper.json', 'IF WAHA Down', 'Log WAHA Health', 0));
  const quiet = js('eg-07-sweeper.json', 'Select Followup');
  assert.match(quiet, /EG\.util\.quietHours/);
  assert.match(quiet, /EG_QUIET_HOURS_START/);
  // A quiet window returns an empty selection, which skips the nudge.
  assert.match(quiet, /if \(quiet\) return \[\{ json: \{\} \}\]/);
});

test('follow-up facts carry the next missing field', () => {
  const src = js('eg-07-sweeper.json', 'Build Followup Payload');
  assert.match(src, /next_missing/);
  assert.match(src, /EG\.leadstate\.nextPrompt/);
});

test('profile and lead state share one date and name implementation', () => {
  const P = require('../lib/profile.cjs');
  const L = require('../lib/leadstate.cjs');
  for (const raw of ['1996-05-01', '01/05/1996', '1 May 1996', 'May 1, 1996', 'not a date', '31/02/1996']) {
    assert.equal(L.normalizeDob(raw), P.normalizeDob(raw), raw);
  }
  assert.equal(P.normalizeName('Rahim Uddin'), 'Rahim Uddin');
  assert.equal(P.normalizeName('Bangladesh'), '');
  assert.equal(P.normalizeName('what is the fee?'), '');
  assert.equal(L.normalizeName('Bangladeshi'), '');
  // The student row restores the same normalised values into lead state.
  const st = L.fromStudent({ full_name: 'Rahim Uddin', date_of_birth: '01/05/1996', highest_education: 'Bachelor' });
  assert.equal(st.fields.name.value, 'Rahim Uddin');
  assert.equal(st.fields.dob.value, '1996-05-01');
});

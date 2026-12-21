#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Duty-hours dry run — executes the real Code-node scripts and IF conditions
//  from the BUILT workflows (n8n/workflows/*.json) inside a sandbox with mocked
//  n8n globals and a controlled clock. Nothing is sent, written or called:
//  no WhatsApp, no database, no network.
//
//  Usage:
//    node tools/duty-dryrun.cjs              # run every scenario, exit 1 on failure
//    node tools/duty-dryrun.cjs --verbose    # also list every passing check
//    node tools/duty-dryrun.cjs --json       # machine-readable result
//
//  Run it after `npm run build` and before deploying. It covers:
//    1. the schedule itself (hour and day boundaries, env switches)
//    2. EG · 01 presence gate and takeover pause length
//    3. EG · 02 duty check and the routing to the "manager_on_duty" response
//    4. EG · 07 nudge gate, queued-assignment notice and the evening catch-up
//    5. catch-up selection (who is and is not handed back to the bot)
//    6. workflow wiring (nodes exist and are connected)
// ---------------------------------------------------------------------------
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, 'n8n', 'workflows');
const args = process.argv.slice(2);
const VERBOSE = args.includes('--verbose');
const JSON_OUT = args.includes('--json');

const load = (file) => JSON.parse(fs.readFileSync(path.join(WF, file), 'utf8'));
const eg01 = load('eg-01-inbound.json');
const eg02 = load('eg-02-orchestrator.json');
const eg07 = load('eg-07-sweeper.json');
const nodeOf = (wf, name) => {
  const hit = wf.nodes.find((n) => n.name === name);
  if (!hit) throw new Error(`node ${name} is missing from the built workflows; run npm run build`);
  return hit;
};
const codeOf = (wf, name) => String(nodeOf(wf, name).parameters.jsCode || '');
const targets = (wf, from, out = 0) => (((wf.connections[from] || {}).main || [])[out] || []).map((c) => c.node);

const DEFAULT_ENV = {
  EG_DUTY_HOURS_ENABLED: 'true', EG_DUTY_HOURS_START: '9', EG_DUTY_HOURS_END: '18', EG_DUTY_OFF_DAYS: 'FRI',
  EG_QUIET_HOURS_OFFSET_MIN: '360', EG_QUIET_HOURS_START: '22', EG_QUIET_HOURS_END: '9',
  EG_PAUSE_HOURS: '24', EG_FOLLOWUP_HOURS: '24', EG_FOLLOWUP_MAX: '3', EG_WAHA_PRESENCE_ENABLED: 'true'
};

// --- sandbox ----------------------------------------------------------------
// n8n runs a Code node as `(function () { <code> })()` with $ helpers in scope.
function runCode(code, now, opts = {}) {
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(now); else super(...a); }
    static now() { return now; }
  }
  const items = opts.items || [];
  const refs = opts.refs || {};
  const env = Object.assign({}, DEFAULT_ENV, opts.env || {});
  const ctx = {
    Date: FakeDate, console, JSON, Object, Array, Number, String, Math, RegExp, Set, Map, Error, Symbol,
    parseInt, parseFloat, isFinite, isNaN
  };
  ctx.globalThis = ctx;
  ctx.$ = (name) => ({
    first: () => ({ json: Object.prototype.hasOwnProperty.call(refs, name) ? refs[name] : {} }),
    all: () => (refs[name + '[]'] || []).map((json) => ({ json }))
  });
  ctx.$input = { all: () => items.map((json) => ({ json })), first: () => ({ json: items[0] || {} }) };
  ctx.$env = env;
  ctx.$json = opts.json !== undefined ? opts.json : (items[0] || {});
  ctx.$execution = { id: 'dry-run' };
  vm.createContext(ctx);
  return vm.runInContext('(function () {\n' + code + '\n})()', ctx, { filename: 'node.js' });
}

// Evaluates an n8n IF node the way the workflow uses it (single condition).
function evalIf(wf, name, now, opts = {}) {
  const cond = nodeOf(wf, name).parameters.conditions.conditions[0];
  const env = Object.assign({}, DEFAULT_ENV, opts.env || {});
  const json = opts.json !== undefined ? opts.json : (opts.items && opts.items[0]) || {};
  const refs = opts.refs || {};
  const $ = (n) => ({ first: () => ({ json: refs[n] || {} }) });
  const raw = String(cond.leftValue || '');
  const expr = raw.startsWith('={{') && raw.endsWith('}}') ? raw.slice(3, -2) : raw;
  const value = vm.runInNewContext('(' + expr + ')', { $json: json, $env: env, $, String, Number, Date });
  const op = cond.operator;
  if (op.type === 'boolean') return op.operation === 'true' ? value === true : value === false;
  if (op.type === 'string') {
    const right = cond.rightValue === undefined || cond.rightValue === '' ? '' : String(cond.rightValue);
    if (op.operation === 'notEmpty') return value !== undefined && value !== null && String(value) !== '';
    if (op.operation === 'empty') return value === undefined || value === null || String(value) === '';
    if (op.operation === 'equals') return String(value) === right.replace(/^={{|}}$/g, '');
    if (op.operation === 'notEquals') return String(value) !== String(right).replace(/^={{|}}$/g, '');
  }
  throw new Error(`unsupported IF operator ${op.type}.${op.operation} on ${name}`);
}

function evalExpression(expression, sandbox) {
  const raw = String(expression || '');
  const expr = raw.startsWith('={{') && raw.endsWith('}}') ? raw.slice(3, -2) : raw;
  return vm.runInNewContext('(' + expr + ')', sandbox);
}

// --- check bookkeeping ------------------------------------------------------
const results = [];
function check(group, label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ group, label, ok, expected, actual });
  if (!ok || VERBOSE) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${label}`);
    if (!ok) {
      console.log(`      expected ${JSON.stringify(expected)}`);
      console.log(`      actual   ${JSON.stringify(actual)}`);
    }
  }
}

// --- time helpers -----------------------------------------------------------
// Dhaka is UTC+6 with no DST. 2026-12-20 is a Sunday, 2026-12-19 a Saturday,
// 2026-12-18 a Friday.
const at = (iso) => Date.parse(iso);
const H = 3600000;
const SHIFT = { start: at('2026-12-20T03:00:00Z'), end: at('2026-12-20T12:00:00Z') }; // Sun 09:00 / 18:00 Dhaka

const buildBatch = codeOf(eg01, 'Build Batch');
const presence = (t, env) => runCode(buildBatch, t, {
  env,
  refs: { 'Debounce Plan': { chatId: 'c1', waId: 'm2', text: 'hello', ts: t, windowStart: t - 60000 } },
  items: [{ message_id: 'm2', status: 'pending_process', created_ms: t - 1000, body: 'hello', wa_timestamp_ms: t, meta_json: '{}' }]
})[0].json;

const takeoverUntil = (t, env) => runCode(codeOf(eg01, 'Takeover Plan'), t, {
  env, refs: { Init: { chatId: 'c1', text: 'manager reply', waId: 'h1', ts: t } }
})[0].json.pause.paused_until_ms;

const hydrate = (t, env) => runCode(codeOf(eg02, 'Hydrate'), t, {
  env,
  refs: { Init: { chatId: 'c1', now: t, waId: 'x', executionId: 'e1' }, 'Get Conversation': {}, 'Get Student': {} }
})[0].json;

const idleChat = (t) => ({
  conversation_id: 'c1', student_id: 'c1', state: 'collecting', flags_json: '{}',
  last_activity_ms: t - 30 * H, nudge_count: 0, ai_paused: false, paused_until_ms: 0
});
const nudge = (t, env) => runCode(codeOf(eg07, 'Select Followup'), t, { env, items: [idleChat(t)] })[0].json;

const assignNotice = (t, env) => runCode(codeOf(eg07, 'Parse Assign Queued'), t, { env, json: { action: 'assign' } })[0].json;

const catchupPlan = (t, env, lockRow) => runCode(codeOf(eg07, 'Duty Catchup Plan'), t, {
  env, refs: { 'Get Duty Row': lockRow === undefined ? { flags_json: '{}' } : lockRow }
})[0].json;

const msg = (id, conv, direction, created, extra) => Object.assign({
  message_id: id, conversation_id: conv, direction, kind: 'text', body: id,
  created_ms: typeof created === 'string' ? at(created) : created
}, extra || {});
const catchupBuild = (t, env, plan, rows) => runCode(codeOf(eg07, 'Build Duty Catchup'), t, {
  env, refs: { 'Duty Catchup Plan': plan }, items: rows
}).map((i) => i.json);

// ===========================================================================
// 1. Schedule: hour and day boundaries, read through the real node code
// ===========================================================================
const ON_DUTY_TIMES = [
  ['Sun 08:59', '2026-12-20T02:59:00Z', false],
  ['Sun 09:00', '2026-12-20T03:00:00Z', true],
  ['Sun 12:00', '2026-12-20T06:00:00Z', true],
  ['Sun 17:59', '2026-12-20T11:59:00Z', true],
  ['Sun 18:00', '2026-12-20T12:00:00Z', false],
  ['Sun 23:30', '2026-12-20T17:30:00Z', false],
  ['Mon 03:00', '2026-12-21T03:00:00Z', true],
  ['Thu 17:30', '2026-12-24T11:30:00Z', true],
  ['Fri 10:00', '2026-12-18T04:00:00Z', false],
  ['Fri 17:00', '2026-12-18T11:00:00Z', false],
  ['Sat 10:00', '2026-12-19T04:00:00Z', true]
];
for (const [label, iso, expected] of ON_DUTY_TIMES) {
  const t = at(iso);
  check('schedule', `${label}: inbound presence flag`, presence(t).managerOnDuty, expected);
  check('schedule', `${label}: orchestrator duty flag`, hydrate(t).managerOnDuty, expected);
}

// Environment switches.
const SUN_NOON = at('2026-12-20T06:00:00Z');
check('schedule', 'switch off: bot handles a Sunday noon message', hydrate(SUN_NOON, { EG_DUTY_HOURS_ENABLED: 'false' }).managerOnDuty, false);
check('schedule', 'switch "0": bot handles a Sunday noon message', presence(SUN_NOON, { EG_DUTY_HOURS_ENABLED: '0' }).managerOnDuty, false);
check('schedule', 'switch off: no evening catch-up', catchupPlan(at('2026-12-20T12:05:00Z'), { EG_DUTY_HOURS_ENABLED: 'false' }).due, false);
check('schedule', 'custom hours 10-17: 09:30 is off duty', presence(at('2026-12-20T03:30:00Z'), { EG_DUTY_HOURS_START: '10', EG_DUTY_HOURS_END: '17' }).managerOnDuty, false);
check('schedule', 'custom hours 10-17: 16:59 is on duty', presence(at('2026-12-20T10:59:00Z'), { EG_DUTY_HOURS_START: '10', EG_DUTY_HOURS_END: '17' }).managerOnDuty, true);
check('schedule', 'custom hours 10-17: takeover pause ends at 17:00', takeoverUntil(at('2026-12-20T10:00:00Z'), { EG_DUTY_HOURS_START: '10', EG_DUTY_HOURS_END: '17' }), at('2026-12-20T11:00:00Z'));
check('schedule', 'two off days: Saturday is off as well', presence(at('2026-12-19T04:00:00Z'), { EG_DUTY_OFF_DAYS: 'FRI,SAT' }).managerOnDuty, false);
check('schedule', 'numeric off day 5: Friday is off', presence(at('2026-12-18T04:00:00Z'), { EG_DUTY_OFF_DAYS: '5' }).managerOnDuty, false);
check('schedule', 'unset keys: defaults are 9-18 with Friday off', [presence(SUN_NOON, {}).managerOnDuty, presence(at('2026-12-18T04:00:00Z'), {}).managerOnDuty], [true, false]);

// ===========================================================================
// 2. EG · 01: presence receipts and takeover pause
// ===========================================================================
check('inbound', 'Sun 10:00: no "seen"/"typing" receipts (IF Presence false)', evalIf(eg01, 'IF Presence', at('2026-12-20T04:00:00Z'), { json: presence(at('2026-12-20T04:00:00Z')) }), false);
check('inbound', 'Sun 19:00: receipts allowed (IF Presence true)', evalIf(eg01, 'IF Presence', at('2026-12-20T13:00:00Z'), { json: presence(at('2026-12-20T13:00:00Z')) }), true);
check('inbound', 'Fri 10:00: receipts allowed on the off day', evalIf(eg01, 'IF Presence', at('2026-12-18T04:00:00Z'), { json: presence(at('2026-12-18T04:00:00Z')) }), true);
check('inbound', 'presence switch still respected off duty', evalIf(eg01, 'IF Presence', at('2026-12-20T13:00:00Z'), { env: { EG_WAHA_PRESENCE_ENABLED: 'false' }, json: presence(at('2026-12-20T13:00:00Z'), { EG_WAHA_PRESENCE_ENABLED: 'false' }) }), false);
check('inbound', 'batch still carries the message text and ids', [presence(SUN_NOON).text, presence(SUN_NOON).message_ids], ['hello', ['m2']]);

check('takeover', 'Sun 10:00: manager reply pauses the bot until 18:00', takeoverUntil(at('2026-12-20T04:00:00Z')), SHIFT.end);
check('takeover', 'Sun 17:59: pause still ends at 18:00', takeoverUntil(at('2026-12-20T11:59:00Z')), SHIFT.end);
check('takeover', 'Sun 19:00: reply off duty keeps the 24 h pause', takeoverUntil(at('2026-12-20T13:00:00Z')), at('2026-12-20T13:00:00Z') + 24 * H);
check('takeover', 'Fri 10:00: reply on the off day keeps the 24 h pause', takeoverUntil(at('2026-12-18T04:00:00Z')), at('2026-12-18T04:00:00Z') + 24 * H);
check('takeover', 'pause reason and state are unchanged', (() => {
  const p = runCode(codeOf(eg01, 'Takeover Plan'), SUN_NOON, { refs: { Init: { chatId: 'c1', text: 'x', waId: 'h1', ts: SUN_NOON } } })[0].json.pause;
  return [p.pause_reason, p.state, p.ai_paused, p.current_step];
})(), ['human_takeover', 'human', true, 'human']);

// ===========================================================================
// 3. EG · 02: routing while the manager is on duty
// ===========================================================================
check('orchestrator', 'IF Manager On Duty is true on duty', evalIf(eg02, 'IF Manager On Duty', SUN_NOON, { json: hydrate(SUN_NOON) }), true);
check('orchestrator', 'IF Manager On Duty is false off duty', evalIf(eg02, 'IF Manager On Duty', at('2026-12-20T13:00:00Z'), { json: hydrate(at('2026-12-20T13:00:00Z')) }), false);
check('orchestrator', 'duplicate check still comes first', targets(eg02, 'Hydrate'), ['IF Duplicate']);
check('orchestrator', 'non-duplicate goes to the duty check', targets(eg02, 'IF Duplicate', 1), ['IF Manager On Duty']);
check('orchestrator', 'on duty goes to the silent response', targets(eg02, 'IF Manager On Duty', 0), ['Respond Manager Duty']);
check('orchestrator', 'off duty continues to the paused handler', targets(eg02, 'IF Manager On Duty', 1), ['IF Paused']);
// The Respond node sends a JSON string built by JSON.stringify.
const dutyBody = evalExpression(nodeOf(eg02, 'Respond Manager Duty').parameters.responseBody, { JSON });
check('orchestrator', 'response is the existing "paused" status with a duty reason', JSON.parse(dutyBody), { ok: true, status: 'paused', reason: 'manager_on_duty' });
check('orchestrator', 'EG · 01 treats that status as handled (no retry)', /accepted|duplicate|paused/.test(codeOf(eg01, 'Parse Orchestrator Ack')) && codeOf(eg01, 'Parse Orchestrator Ack').includes("status === 'paused'"), true);
check('orchestrator', 'a brand-new chat on duty is not created or leased yet', (() => {
  const h = hydrate(SUN_NOON);
  return [h.isNew, h.processingBusy, h.conv.state];
})(), [true, false, 'new']);

// ===========================================================================
// 4. EG · 07: nudges, queued-assignment notice, catch-up timing
// ===========================================================================
// A nudge is allowed only off duty and outside quiet hours (22:00-09:00).
const NUDGE_TIMES = [
  ['Sun 08:59 (quiet hours)', '2026-12-20T02:59:00Z', false],
  ['Sun 10:00 (on duty)', '2026-12-20T04:00:00Z', false],
  ['Sun 18:05', '2026-12-20T12:05:00Z', true],
  ['Sun 21:59', '2026-12-20T15:59:00Z', true],
  ['Sun 22:00 (quiet hours)', '2026-12-20T16:00:00Z', false],
  ['Fri 12:00 (off day)', '2026-12-18T06:00:00Z', true],
  ['Sat 10:00 (on duty)', '2026-12-19T04:00:00Z', false]
];
for (const [label, iso, expected] of NUDGE_TIMES) {
  const t = at(iso);
  check('nudge', `${label}: idle chat ${expected ? 'is' : 'is not'} nudged`, !!nudge(t).conversation, expected);
}
check('nudge', 'a chat the manager replied to is never nudged', (() => {
  const t = at('2026-12-20T13:00:00Z');
  const c = Object.assign(idleChat(t), { state: 'human', ai_paused: true, paused_until_ms: 0 });
  return !!runCode(codeOf(eg07, 'Select Followup'), t, { items: [c] })[0].json.conversation;
})(), false);

check('assign notice', 'Sun 10:00: student notice withheld', [assignNotice(at('2026-12-20T04:00:00Z')).managerOnDuty, evalIf(eg07, 'IF Assigned Now', at('2026-12-20T04:00:00Z'), { json: assignNotice(at('2026-12-20T04:00:00Z')) })], [true, false]);
check('assign notice', 'Sun 19:00: student notice sent', evalIf(eg07, 'IF Assigned Now', at('2026-12-20T13:00:00Z'), { json: assignNotice(at('2026-12-20T13:00:00Z')) }), true);
check('assign notice', 'a failed assignment never sends a notice', evalIf(eg07, 'IF Assigned Now', at('2026-12-20T13:00:00Z'), { json: { action: 'error', managerOnDuty: false } }), false);
check('assign notice', 'the assignment itself is not gated (runs before the IF)', targets(eg07, 'Assign Queued'), ['Parse Assign Queued']);

const CATCHUP_TIMES = [
  ['Sun 17:55 (shift not ended)', '2026-12-20T11:55:00Z', false],
  ['Sun 18:04 (grace not over)', '2026-12-20T12:04:00Z', false],
  ['Sun 18:05', '2026-12-20T12:05:00Z', true],
  ['Sun 21:00 (still owed after downtime)', '2026-12-20T15:00:00Z', true],
  ['Fri 18:05 (off day)', '2026-12-18T12:05:00Z', false],
  ['Sat 18:05', '2026-12-19T12:05:00Z', true]
];
for (const [label, iso, expected] of CATCHUP_TIMES) {
  check('catch-up timing', `${label}: due = ${expected}`, catchupPlan(at(iso)).due, expected);
}
const duePlan = catchupPlan(at('2026-12-20T12:05:00Z'));
check('catch-up timing', 'window is the shift: 09:00 to 18:00', [duePlan.windowStartMs, duePlan.windowEndMs], [SHIFT.start, SHIFT.end]);
check('catch-up timing', 'marks the day on the lock row', JSON.parse(duePlan.flags_json).duty_catchup_day, '2026-12-20');
check('catch-up timing', 'keeps other lock-row flags', JSON.parse(catchupPlan(at('2026-12-20T12:05:00Z'), {}, { flags_json: JSON.stringify({ other: 1 }) }).flags_json), { other: 1, duty_catchup_day: '2026-12-20' });
check('catch-up timing', 'not due twice on the same day', catchupPlan(at('2026-12-20T12:05:00Z'), {}, { flags_json: JSON.stringify({ duty_catchup_day: '2026-12-20' }) }).due, false);
check('catch-up timing', 'a missing lock row does not crash the plan', catchupPlan(at('2026-12-20T12:05:00Z'), {}, {}).due, true);
check('catch-up timing', 'IF Duty Catchup Due follows the plan', targets(eg07, 'Duty Catchup Plan'), ['IF Duty Catchup Due']);
check('catch-up timing', 'due reads messages, not-due stops', [targets(eg07, 'IF Duty Catchup Due', 0), targets(eg07, 'IF Duty Catchup Due', 1)], [['Get Duty Messages'], []]);

// ===========================================================================
// 5. Catch-up selection
// ===========================================================================
const CATCH_T = at('2026-12-20T12:05:00Z');
// Chat ids of the turns handed back to the bot (the "nothing owed" placeholder has none).
const selected = (rows) => catchupBuild(CATCH_T, {}, duePlan, rows).map((x) => x.chatId).filter((id) => !!id);
const sample = [
  msg('a1', 'chatA', 'in', '2026-12-20T04:00:00Z', { body: 'GPA 4.5' }),
  msg('a2', 'chatA', 'in', '2026-12-20T08:00:00Z', { body: 'IELTS 6.5' }),
  msg('b1', 'chatB', 'in', '2026-12-20T04:00:00Z'),
  msg('b2', 'chatB', 'human', '2026-12-20T04:05:00Z'),
  msg('b3', 'chatB', 'in', '2026-12-20T09:00:00Z'),
  msg('c1', 'chatC', 'in', '2026-12-20T05:00:00Z'),
  msg('c2', 'chatC', 'out', '2026-12-20T12:00:05Z', { meta_json: JSON.stringify({ inbound_message_id: 'c1' }) }),
  msg('d1', 'chatD', 'in', '2026-12-20T02:30:00Z'),
  msg('e1', 'chatE', 'in', '2026-12-20T12:00:30Z'),
  msg('f1', 'chatF', 'in', '2026-12-20T05:00:00Z', { kind: 'media', body: '[media message]' }),
  msg('g1', 'chatG', 'in', '2026-12-20T05:00:00Z'),
  msg('x1', 'chatG', 'human', '2026-12-20T11:00:00Z'),
  msg('g2', 'chatG', 'in', '2026-12-20T11:30:00Z'),
  msg('o1', '__ops__', 'in', '2026-12-20T05:00:00Z')
];
check('catch-up selection', 'chats handed back: unanswered, partly answered and after her last reply', selected(sample), ['chatA', 'chatB', 'chatG']);
const built = catchupBuild(CATCH_T, {}, duePlan, sample);
check('catch-up selection', 'one turn per chat, oldest first, newest message id as reference', built.map((x) => [x.chatId, x.waId, x.message_ids]), [
  ['chatA', 'a2', ['a1', 'a2']], ['chatB', 'b3', ['b3']], ['chatG', 'g2', ['g2']]
]);
check('catch-up selection', 'all unanswered messages of a chat are combined into the text', built[0].text, 'GPA 4.5\nIELTS 6.5');
check('catch-up selection', 'payload is a persisted user turn for the orchestrator', [built[0].kind, built[0].persisted, typeof built[0].ts], ['user', true, 'number']);
check('catch-up selection', 'skips: replied by manager, answered by bot, before shift, after shift, media only, system chats', selected(sample).filter((c) => ['chatC', 'chatD', 'chatE', 'chatF', '__ops__'].includes(c)), []);
check('catch-up selection', 'a reply covering an 18:00 burst is not sent twice', selected([
  msg('late', 'chatH', 'in', '2026-12-20T11:59:59Z'), msg('after', 'chatH', 'in', '2026-12-20T12:00:01Z'),
  msg('r', 'chatH', 'out', '2026-12-20T12:00:05Z', { meta_json: JSON.stringify({ inbound_message_id: 'after' }) })
]), []);
check('catch-up selection', 'a reply to a much later message leaves an older one owed', selected([
  msg('old', 'chatI', 'in', '2026-12-20T09:58:00Z'), msg('after', 'chatI', 'in', '2026-12-20T12:00:01Z'),
  msg('r', 'chatI', 'out', '2026-12-20T12:00:05Z', { meta_json: JSON.stringify({ inbound_message_id: 'after' }) })
]), ['chatI']);
check('catch-up selection', 'an outbound row without a reference (nudge) does not count as an answer', selected([
  msg('q1', 'chatJ', 'in', '2026-12-20T05:00:00Z'), msg('nudge', 'chatJ', 'out', '2026-12-20T05:10:00Z', { meta_json: '{}' })
]), ['chatJ']);
check('catch-up selection', 'nothing owed -> one empty item so the day is still marked done', catchupBuild(CATCH_T, {}, duePlan, []), [{}]);
check('catch-up selection', 'IF Duty Catchup Ready: empty selection goes straight to the marker', evalIf(eg07, 'IF Duty Catchup Ready', CATCH_T, { json: {} }), false);
check('catch-up selection', 'IF Duty Catchup Ready: a real turn calls the orchestrator', evalIf(eg07, 'IF Duty Catchup Ready', CATCH_T, { json: built[0] }), true);
check('catch-up selection', 'marker is written on both paths, and the call path is gated on the acknowledgement', [targets(eg07, 'IF Duty Catchup Ready', 1), targets(eg07, 'Call Duty Catchup'), targets(eg07, 'Parse Duty Ack'), targets(eg07, 'IF Duty Ack Ok')], [['Mark Duty Catchup Done'], ['Parse Duty Ack'], ['IF Duty Ack Ok'], ['Mark Duty Catchup Done']]);
check('catch-up selection', 'marker keeps the flags the plan prepared', /Duty Catchup Plan'\)\.first\(\)\.json\.flags_json/.test(codeOf(eg07, 'Mark Duty Catchup Done') + JSON.stringify(nodeOf(eg07, 'Mark Duty Catchup Done').parameters)), true);

// ===========================================================================
// 6. Wiring
// ===========================================================================
check('wiring', 'EG · 01: batch -> presence -> orchestrator unchanged', [targets(eg01, 'IF Batch Ready', 0), targets(eg01, 'IF Presence', 1), targets(eg01, 'Start Typing')], [['IF Presence'], ['Call Orchestrator'], ['Call Orchestrator']]);
check('wiring', 'EG · 02: paused handler still follows the duty check', targets(eg02, 'IF Manager On Duty', 1), ['IF Paused']);
check('wiring', 'EG · 02: the silent response has no outgoing connection', targets(eg02, 'Respond Manager Duty'), []);
check('wiring', 'EG · 07: catch-up hangs off the 5-minute trigger', targets(eg07, 'Every 5 Minutes').includes('Get Duty Row'), true);
check('wiring', 'EG · 07: full catch-up chain', [targets(eg07, 'Get Duty Row'), targets(eg07, 'Get Duty Messages'), targets(eg07, 'Build Duty Catchup'), targets(eg07, 'IF Duty Catchup Ready', 0)], [['Duty Catchup Plan'], ['Build Duty Catchup'], ['IF Duty Catchup Ready'], ['Call Duty Catchup']]);
check('wiring', 'EG · 07: catch-up call targets the orchestrator with the internal token', /webhook\/eg-orchestrator/.test(JSON.stringify(nodeOf(eg07, 'Call Duty Catchup').parameters)) && /X-EG-Token/.test(JSON.stringify(nodeOf(eg07, 'Call Duty Catchup').parameters)), true);
check('wiring', 'every new sweeper node is reachable from a trigger', (() => {
  const seen = new Set();
  const queue = [];
  for (const n of eg07.nodes) if (n.type === 'n8n-nodes-base.scheduleTrigger') for (const g of (eg07.connections[n.name] || {}).main || []) for (const c of g || []) queue.push(c.node);
  while (queue.length) { const n = queue.shift(); if (seen.has(n)) continue; seen.add(n); for (const g of (eg07.connections[n] || {}).main || []) for (const c of g || []) queue.push(c.node); }
  return ['Get Duty Row', 'Duty Catchup Plan', 'Get Duty Messages', 'Build Duty Catchup', 'Call Duty Catchup', 'Mark Duty Catchup Done'].every((n) => seen.has(n));
})(), true);

// --- summary ----------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
const groups = [...new Set(results.map((r) => r.group))].map((g) => ({ group: g, total: results.filter((r) => r.group === g).length, failed: results.filter((r) => r.group === g && !r.ok).length }));
if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, total: results.length, passed: results.length - failed.length, failed: failed.length, groups, failures: failed }, null, 2));
} else {
  for (const g of groups) console.log(`${g.failed ? 'FAIL' : 'ok  '}  ${String(g.total).padStart(3)} checks  ${g.group}${g.failed ? ` (${g.failed} failed)` : ''}`);
  console.log(`\n${failed.length ? `${failed.length} of ${results.length} dry-run checks FAILED` : `All ${results.length} dry-run checks passed.`}`);
}
process.exit(failed.length ? 1 : 0);

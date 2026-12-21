// ============================================================================
//  Manager duty hours: the bot is silent while the human manager is on duty
//  (09:00–18:00 Asia/Dhaka, Saturday–Thursday, Friday off) and takes over
//  outside the shift. At the end of each duty day, unanswered chats from the
//  shift get one bot follow-up.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const U = require('../lib/util.cjs');

const OPTS = { enabled: true, start: 9, end: 18, offDays: 'FRI', offsetMinutes: 360 };

// 2026-12-20 is a Sunday; 2026-12-18 is a Friday; 2026-12-19 is a Saturday.
// Dhaka is a fixed UTC+6, so 10:00 Dhaka is 04:00Z.
test('dutyState: on duty on a working day only inside [09:00, 18:00)', () => {
  assert.equal(U.dutyState(Date.parse('2026-12-20T02:59:00Z'), OPTS).onDuty, false); // Sun 08:59
  assert.equal(U.dutyState(Date.parse('2026-12-20T03:00:00Z'), OPTS).onDuty, true);  // Sun 09:00
  assert.equal(U.dutyState(Date.parse('2026-12-20T11:59:00Z'), OPTS).onDuty, true);  // Sun 17:59
  assert.equal(U.dutyState(Date.parse('2026-12-20T12:00:00Z'), OPTS).onDuty, false); // Sun 18:00
});

test('dutyState: Friday is off all day, Saturday is a working day', () => {
  const fri = U.dutyState(Date.parse('2026-12-18T04:00:00Z'), OPTS); // Fri 10:00
  assert.equal(fri.onDuty, false);
  assert.equal(fri.isDutyDay, false);
  assert.equal(fri.shiftEndMs, 0);
  const sat = U.dutyState(Date.parse('2026-12-19T04:00:00Z'), OPTS); // Sat 10:00
  assert.equal(sat.onDuty, true);
  assert.equal(sat.isDutyDay, true);
});

test('dutyState: the shift ends at 18:00 Dhaka so a takeover pause can expire with it', () => {
  const d = U.dutyState(Date.parse('2026-12-20T04:00:00Z'), OPTS); // Sun 10:00
  assert.equal(d.onDuty, true);
  assert.equal(d.shiftEndMs, Date.parse('2026-12-20T12:00:00Z')); // 18:00 Dhaka
  assert.equal(d.todayStartMs, Date.parse('2026-12-20T03:00:00Z')); // 09:00 Dhaka
  assert.equal(d.todayEndMs, Date.parse('2026-12-20T12:00:00Z'));
});

test('dutyState: disabled means the bot always handles chats', () => {
  const d = U.dutyState(Date.parse('2026-12-20T04:00:00Z'), Object.assign({}, OPTS, { enabled: false }));
  assert.equal(d.enabled, false);
  assert.equal(d.onDuty, false);
});

test('dutyOffDays accepts names, numbers and several days; blank defaults to Friday', () => {
  assert.deepEqual(U.dutyOffDays('FRI'), [5]);
  assert.deepEqual(U.dutyOffDays('fri,sat'), [5, 6]);
  assert.deepEqual(U.dutyOffDays('5'), [5]);
  assert.deepEqual(U.dutyOffDays(''), [5]);
  assert.deepEqual(U.dutyOffDays(undefined), [5]);
});

test('dutyFromEnv uses the defaults and reads the env switches', () => {
  const at = Date.parse('2026-12-20T04:00:00Z'); // Sun 10:00 Dhaka
  const d = U.dutyFromEnv({}, at);
  assert.equal(d.onDuty, true);
  assert.equal(d.startHour, 9);
  assert.equal(d.endHour, 18);
  assert.deepEqual(d.offDays, [5]);
  assert.equal(U.dutyFromEnv({ EG_DUTY_HOURS_ENABLED: 'false' }, at).onDuty, false);
  assert.equal(U.dutyFromEnv({ EG_DUTY_OFF_DAYS: 'FRI,SAT' }, Date.parse('2026-12-19T04:00:00Z')).onDuty, false);
  assert.equal(U.dutyFromEnv({ EG_DUTY_HOURS_START: '10', EG_DUTY_HOURS_END: '17' }, at).shiftEndMs, Date.parse('2026-12-20T11:00:00Z'));
});

// --- evening catch-up selection ---------------------------------------------
const START = Date.parse('2026-12-20T03:00:00Z'); // Sun 09:00 Dhaka
const END = Date.parse('2026-12-20T12:00:00Z');   // Sun 18:00 Dhaka

function msg(id, conv, direction, at, extra) {
  const t = Date.parse(at);
  return Object.assign({
    message_id: id,
    conversation_id: conv,
    direction: direction,
    kind: 'text',
    body: id,
    created_ms: t,
    wa_timestamp_ms: t,
    meta_json: '{}'
  }, extra || {});
}

test('dutyUnanswered combines one chat\'s unanswered shift messages into one turn', () => {
  const rows = [
    msg('m1', 'chatA', 'in', '2026-12-20T04:00:00Z', { body: 'GPA 4.5' }),
    msg('m2', 'chatA', 'in', '2026-12-20T04:05:00Z', { body: 'IELTS 6.5' })
  ];
  const out = U.dutyUnanswered(rows, START, END);
  assert.equal(out.length, 1);
  assert.equal(out[0].chatId, 'chatA');
  assert.equal(out[0].text, 'GPA 4.5\nIELTS 6.5');
  assert.equal(out[0].waId, 'm2');
  assert.deepEqual(out[0].message_ids, ['m1', 'm2']);
});

test('dutyUnanswered: a later manager reply answers earlier messages only', () => {
  const rows = [
    msg('m1', 'chatA', 'in', '2026-12-20T04:00:00Z'),
    msg('h1', 'chatA', 'human', '2026-12-20T04:05:00Z'),
    msg('m2', 'chatA', 'in', '2026-12-20T08:00:00Z')
  ];
  const out = U.dutyUnanswered(rows, START, END);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].message_ids, ['m2']);
});

test('dutyUnanswered: a bot reply answers only the message id in its meta', () => {
  const rows = [
    msg('m1', 'chatA', 'in', '2026-12-20T04:00:00Z'),
    msg('m2', 'chatA', 'in', '2026-12-20T08:00:00Z'),
    msg('o1', 'chatA', 'out', '2026-12-20T12:01:00Z', { meta_json: JSON.stringify({ inbound_message_id: 'm2' }) })
  ];
  const out = U.dutyUnanswered(rows, START, END);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].message_ids, ['m1']);
  assert.equal(out[0].text, 'm1');
});

test('dutyUnanswered ignores messages outside the shift, media, system chats and chats with no pending text', () => {
  const rows = [
    msg('early', 'chatA', 'in', '2026-12-20T02:59:00Z'),
    msg('atEnd', 'chatA', 'in', '2026-12-20T12:00:00Z'),
    msg('media', 'chatB', 'in', '2026-12-20T05:00:00Z', { kind: 'media' }),
    msg('ops', '__ops__', 'in', '2026-12-20T05:00:00Z'),
    msg('ok', 'chatC', 'in', '2026-12-20T05:00:00Z'),
    msg('answered', 'chatD', 'in', '2026-12-20T05:00:00Z'),
    msg('answer', 'chatD', 'out', '2026-12-20T05:01:00Z', { meta_json: JSON.stringify({ inbound_message_id: 'answered' }) })
  ];
  const out = U.dutyUnanswered(rows, START, END);
  assert.deepEqual(out.map((x) => x.chatId), ['chatC']);
});

test('dutyUnanswered does not resend a burst that the first off-duty reply already covered', () => {
  const burst = [
    msg('late', 'chatA', 'in', '2026-12-20T11:59:59Z'),   // 17:59:59, inside the shift
    msg('after', 'chatA', 'in', '2026-12-20T12:00:01Z'),  // 18:00:01, outside the shift
    msg('o1', 'chatA', 'out', '2026-12-20T12:00:05Z', { meta_json: JSON.stringify({ inbound_message_id: 'after' }) })
  ];
  assert.deepEqual(U.dutyUnanswered(burst, START, END), []);
  // A reply to a much later message does not cover an older unanswered one.
  const separate = [
    msg('old', 'chatA', 'in', '2026-12-20T09:58:00Z'),    // 15:58
    msg('after', 'chatA', 'in', '2026-12-20T12:00:01Z'),
    msg('o1', 'chatA', 'out', '2026-12-20T12:00:05Z', { meta_json: JSON.stringify({ inbound_message_id: 'after' }) })
  ];
  assert.deepEqual(U.dutyUnanswered(separate, START, END).map((x) => x.message_ids), [['old']]);
});

// --- workflow wiring --------------------------------------------------------
function wf(file) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', file), 'utf8'));
}
function node(w, name) {
  const hit = w.nodes.find((n) => n.name === name);
  assert.ok(hit, `node ${name} is missing`);
  return hit;
}
function js(w, name) {
  return node(w, name).parameters.jsCode || '';
}
function targets(w, from, out = 0) {
  return ((w.connections[from] || { main: [] }).main[out] || []).map((c) => c.node);
}

test('EG · 01 suppresses presence and ends a takeover pause at the shift end', () => {
  const w = wf('eg-01-inbound.json');
  assert.match(js(w, 'Build Batch'), /EG\.util\.dutyFromEnv/);
  assert.match(js(w, 'Build Batch'), /managerOnDuty/);
  const presence = String(node(w, 'IF Presence').parameters.conditions.conditions[0].leftValue);
  assert.match(presence, /EG_WAHA_PRESENCE_ENABLED/);
  assert.match(presence, /managerOnDuty/);
  assert.match(js(w, 'Takeover Plan'), /EG\.util\.dutyFromEnv/);
  assert.match(js(w, 'Takeover Plan'), /duty\.onDuty \? duty\.shiftEndMs/);
});

test('EG · 02 returns paused for manager_on_duty before paused/busy handling', () => {
  const w = wf('eg-02-orchestrator.json');
  assert.match(js(w, 'Hydrate'), /EG\.util\.dutyFromEnv/);
  assert.ok(node(w, 'IF Manager On Duty'));
  const respond = node(w, 'Respond Manager Duty');
  assert.match(String(respond.parameters.responseBody), /manager_on_duty/);
  assert.ok(targets(w, 'IF Duplicate', 1).indexOf('IF Manager On Duty') > -1);
  assert.ok(targets(w, 'IF Manager On Duty', 0).indexOf('Respond Manager Duty') > -1);
  assert.ok(targets(w, 'IF Manager On Duty', 1).indexOf('IF Paused') > -1);
});

test('EG · 07 skips nudges on duty and runs the evening catch-up once per duty day', () => {
  const w = wf('eg-07-sweeper.json');
  const followup = js(w, 'Select Followup');
  assert.match(followup, /EG\.util\.dutyFromEnv/);
  assert.match(followup, /if \(duty\.onDuty\) return \[\{ json: \{\} \}\]/);
  // A queued lead is still assigned and the counselor notified during the
  // shift, but the student-facing notice waits until the manager is off duty.
  assert.match(js(w, 'Parse Assign Queued'), /EG\.util\.dutyFromEnv/);
  const assigned = String(node(w, 'IF Assigned Now').parameters.conditions.conditions[0].leftValue);
  assert.match(assigned, /action === 'assign'/);
  assert.match(assigned, /managerOnDuty !== true/);
  assert.ok(targets(w, 'Every 5 Minutes').indexOf('Get Duty Row') > -1);
  assert.ok(targets(w, 'Get Duty Row').indexOf('Duty Catchup Plan') > -1);
  assert.ok(targets(w, 'Duty Catchup Plan').indexOf('IF Duty Catchup Due') > -1);
  assert.ok(targets(w, 'IF Duty Catchup Due', 0).indexOf('Get Duty Messages') > -1);
  assert.ok(targets(w, 'Get Duty Messages').indexOf('Build Duty Catchup') > -1);
  assert.ok(targets(w, 'Build Duty Catchup').indexOf('IF Duty Catchup Ready') > -1);
  assert.ok(targets(w, 'IF Duty Catchup Ready', 0).indexOf('Call Duty Catchup') > -1);
  assert.ok(targets(w, 'IF Duty Catchup Ready', 1).indexOf('Mark Duty Catchup Done') > -1);
  // The day marker is written only after the orchestrator acknowledged every
  // catch-up call; a timeout or busy reply leaves it unset for the next sweep.
  assert.ok(targets(w, 'Call Duty Catchup').indexOf('Parse Duty Ack') > -1);
  assert.ok(targets(w, 'Parse Duty Ack').indexOf('IF Duty Ack Ok') > -1);
  assert.ok(targets(w, 'IF Duty Ack Ok', 0).indexOf('Mark Duty Catchup Done') > -1);
  assert.match(js(w, 'Parse Duty Ack'), /all_ok/);
  assert.match(js(w, 'Duty Catchup Plan'), /flags\.duty_catchup_day/);
  assert.match(js(w, 'Duty Catchup Plan'), /duty\.todayEndMs \+ graceMs/);
  assert.match(js(w, 'Build Duty Catchup'), /EG\.util\.dutyUnanswered/);
});

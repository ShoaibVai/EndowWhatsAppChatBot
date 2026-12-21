const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
const A = require('../lib/assignment.cjs');

const NOW = 1_800_000_000_000;

function counselor(id, overrides) {
  return Object.assign({
    counselor_id: id,
    name: id,
    programs: JSON.stringify(['BACHELOR', 'MASTER']),
    languages: JSON.stringify(['en', 'bn']),
    max_capacity: 3,
    active: true,
    priority: 0,
    last_assigned_ms: 0
  }, overrides || {});
}

function assignment(id, counselorId, status) {
  return { assignment_id: id, student_id: 's' + id, counselor_id: counselorId, status: status || 'active' };
}

test('lowest workload wins', () => {
  const counselors = [counselor('c1'), counselor('c2')];
  const assignments = [assignment('1', 'c1'), assignment('2', 'c1')];
  const out = A.selectCounselor({ counselors, assignments, program: 'BACHELOR' });
  assert.equal(out.counselor.counselor_id, 'c2');
  assert.equal(out.load, 0);
});

test('priority breaks a workload tie', () => {
  const counselors = [counselor('c1', { priority: 5 }), counselor('c2', { priority: 10 })];
  const out = A.selectCounselor({ counselors, assignments: [], program: 'BACHELOR' });
  assert.equal(out.counselor.counselor_id, 'c2');
});

test('round-robin breaks a priority and workload tie by oldest assignment', () => {
  const counselors = [counselor('c1', { last_assigned_ms: 500 }), counselor('c2', { last_assigned_ms: 100 })];
  const out = A.selectCounselor({ counselors, assignments: [], program: 'BACHELOR' });
  assert.equal(out.counselor.counselor_id, 'c2');
});

test('program mismatch produces no candidate', () => {
  const mismatch = A.selectCounselor({ counselors: [counselor('c1', { programs: JSON.stringify(['PHD']) })], assignments: [], program: 'BACHELOR' });
  assert.equal(mismatch.counselor, null);
  assert.equal(mismatch.reason, 'no_program_match');
});

test('max_capacity is ignored; workload alone decides', () => {
  const over = A.selectCounselor({
    counselors: [counselor('c1', { max_capacity: 1 })],
    assignments: [assignment('1', 'c1'), assignment('2', 'c1')],
    program: 'BACHELOR'
  });
  assert.equal(over.counselor.counselor_id, 'c1');
  assert.equal(over.load, 2);
});

test('inactive counselors are ignored', () => {
  const out = A.selectCounselor({ counselors: [counselor('c1', { active: false })], assignments: [], program: 'BACHELOR' });
  assert.equal(out.counselor, null);
  assert.equal(out.reason, 'no_active_counselors');
});

test('an existing active assignment is never duplicated', () => {
  const student = { student_id: 's1', target_program: 'BACHELOR' };
  const out = A.assignForStudent({ student, counselors: [counselor('c1')], assignments: [assignment('1', 'c1', 'assigned')], program: 'BACHELOR', nowMs: NOW });
  assert.equal(out.action, 'existing');
  assert.equal(out.assignment.counselor_id, 'c1');
});

test('a queued assignment is created when no counselor exists', () => {
  const out = A.assignForStudent({ student: { student_id: 's1', target_program: 'BACHELOR' }, counselors: [], assignments: [], program: 'BACHELOR', nowMs: NOW });
  assert.equal(out.action, 'queue');
  assert.equal(out.assignment.status, 'queued');
  assert.equal(out.assignment.counselor_id, '');
});

test('a queued row is promoted in place when a counselor becomes free', () => {
  const student = { student_id: 's1', target_program: 'BACHELOR' };
  const queued = { assignment_id: 'que_1', student_id: 's1', conversation_id: 's1', counselor_id: '', program: 'BACHELOR', status: 'queued', version: 0, created_at: '2026-01-01T00:00:00.000Z' };
  const out = A.assignForStudent({ student, counselors: [counselor('c1')], assignments: [queued], program: 'BACHELOR', nowMs: NOW });
  assert.equal(out.action, 'assign');
  assert.equal(out.promoted, true);
  assert.equal(out.assignment.assignment_id, 'que_1', 'reuses the waiting row id');
  assert.equal(out.assignment.status, 'assigned');
  assert.equal(out.assignment.counselor_id, 'c1');
  assert.equal(out.assignment.created_at, '2026-01-01T00:00:00.000Z');
});

test('a queued row is not duplicated while it still waits', () => {
  const student = { student_id: 's1', target_program: 'BACHELOR' };
  const queued = { assignment_id: 'que_1', student_id: 's1', counselor_id: '', status: 'queued', reason: 'lock_busy' };
  const out = A.assignForStudent({ student, counselors: [], assignments: [queued], program: 'BACHELOR', nowMs: NOW });
  assert.equal(out.action, 'existing');
  assert.equal(out.queued, true);
  assert.equal(out.assignment.assignment_id, 'que_1');
  assert.notEqual(out.assignment.status, 'assigned');
});

test('a settled assignment beats a stale queued row', () => {
  const student = { student_id: 's1', target_program: 'BACHELOR' };
  const assigned = { assignment_id: 'asg_1', student_id: 's1', counselor_id: 'c1', status: 'assigned' };
  const queued = { assignment_id: 'que_1', student_id: 's1', counselor_id: '', status: 'queued' };
  const out = A.assignForStudent({ student, counselors: [counselor('c1')], assignments: [queued, assigned], program: 'BACHELOR', nowMs: NOW });
  assert.equal(out.action, 'existing');
  assert.equal(out.assignment.assignment_id, 'asg_1');
});

test('a missing lock row is claimed by insert, never reported as busy', () => {
  const plan = A.lockPlan({ lockRow: null, owner: 'me', nowMs: NOW, ttlSec: 90 });
  assert.equal(plan.acquired, true);
  assert.equal(plan.needsInsert, true);
  assert.equal(plan.lock_id, A.LOCK_ID);
  assert.equal(plan.version, 1);
  assert.equal(plan.filters[0].keyName, 'conversation_id');
  assert.equal(plan.filters[0].keyValue, A.LOCK_ID);
  assert.equal(plan.columns.assignment_lease_owner, 'me');
  assert.equal(plan.columns.version, 1);
});

test('lock acquisition is a version compare-and-set', () => {
  const busy = A.lockPlan({ lockRow: { conversation_id: A.LOCK_ID, version: 4, assignment_lease_owner: 'other', assignment_lease_expires_ms: NOW + 10_000 }, owner: 'me', nowMs: NOW, ttlSec: 90 });
  assert.equal(busy.acquired, false);
  const free = A.lockPlan({ lockRow: { conversation_id: A.LOCK_ID, version: 4, assignment_lease_owner: '', assignment_lease_expires_ms: 0 }, owner: 'me', nowMs: NOW, ttlSec: 90 });
  assert.equal(free.acquired, true);
  assert.equal(free.version, 5);
  assert.equal(free.filters[1].keyName, 'version');
  assert.equal(free.filters[1].keyValue, 4);
});

test('an expired lock can be acquired', () => {
  const out = A.lockPlan({ lockRow: { conversation_id: A.LOCK_ID, version: 2, assignment_lease_owner: 'dead', assignment_lease_expires_ms: NOW - 1 }, owner: 'me', nowMs: NOW, ttlSec: 90 });
  assert.equal(out.acquired, true);
  assert.equal(out.version, 3);
});

test('release only clears the lock when owner and version still match', () => {
  const out = A.releasePlan({ owner: 'me', version: 5 });
  assert.equal(out.filters.length, 3);
  assert.equal(out.columns.version, 6);
  assert.equal(out.columns.assignment_lease_owner, '');
});

test('a batch is distributed evenly, one by one', () => {
  const counselors = [counselor('c1'), counselor('c2')];
  const students = [
    { student_id: 'a', target_program: 'BACHELOR' },
    { student_id: 'b', target_program: 'BACHELOR' },
    { student_id: 'c', target_program: 'BACHELOR' },
    { student_id: 'd', target_program: 'BACHELOR' },
    { student_id: 'e', target_program: 'BACHELOR' }
  ];
  const out = A.simulateBatch({ students, counselors, assignments: [], nowMs: NOW });
  assert.equal(out.assigned.length, 5);
  assert.equal(out.queued.length, 0);
  const counts = {};
  for (const row of out.assigned) counts[row.assignment.counselor_id] = (counts[row.assignment.counselor_id] || 0) + 1;
  assert.deepEqual(Object.values(counts).sort(), [2, 3], '5 students split 3/2');
});

// ============================================================================
//  Counselor assignment policy and the global assignment mutex.
//  Data Tables have no transactions and no atomic increment, so every
//  assignment runs inside one CAS-acquired lock row.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const LOCK_ID = '__assignment_lock__';
  const ACTIVE_STATUSES = ['assigned', 'active'];
  const PENDING_STATUSES = ['assigned', 'active', 'queued'];

  function programsOf(c) {
    return U.asArray(c && c.programs, []).map((x) => U.str(x).toUpperCase()).filter(Boolean);
  }

  function languagesOf(c) {
    return U.asArray(c && c.languages, []).map((x) => U.str(x).toLowerCase()).filter(Boolean);
  }

  // The complex-question counselor is excluded from automatic rotation but
  // stays active for explicit handovers and manual/admin assignment.
  function isExcluded(c, excludeIds, excludeEmails) {
    const id = U.str(c && c.counselor_id).toUpperCase();
    const email = U.str(c && c.email).toLowerCase();
    if (id && excludeIds.indexOf(id) > -1) return true;
    if (email && excludeEmails.indexOf(email) > -1) return true;
    return false;
  }

  function counts(assignments) {
    const map = {};
    for (const a of assignments || []) {
      if (!a || ACTIVE_STATUSES.indexOf(U.str(a.status)) < 0) continue;
      const id = U.str(a.counselor_id);
      if (!id) continue;
      map[id] = (map[id] || 0) + 1;
    }
    return map;
  }

  function activeForStudent(assignments, studentId) {
    return (assignments || []).filter((a) => U.str(a.student_id) === U.str(studentId) && PENDING_STATUSES.indexOf(U.str(a.status)) > -1);
  }

  function selectCounselor(input) {
    const program = U.str(input.program).toUpperCase();
    const load = counts(input.assignments || []);
    const list = (input.counselors || []).filter((c) => c && c.active === true);
    const excludeIds = U.asArray(input.excludeIds, []).map((x) => U.str(x).toUpperCase()).filter(Boolean);
    const excludeEmails = U.asArray(input.excludeEmails, []).map((x) => U.str(x).toLowerCase()).filter(Boolean);
    const eligible = [];
    const noProgram = !program || program === 'UNKNOWN';
    for (const c of list) {
      if (isExcluded(c, excludeIds, excludeEmails)) continue;
      const programs = programsOf(c);
      const matches = noProgram || programs.length === 0 || programs.indexOf('*') > -1 || programs.indexOf('ALL') > -1 || programs.indexOf(program) > -1;
      if (!matches) continue;
      const current = load[U.str(c.counselor_id)] || 0;
      // No capacity gate: every active counselor who handles the programme is
      // eligible, and the workload sort below distributes one by one.
      eligible.push({ counselor: c, load: current, capacity: U.int(c.max_capacity, 0), priority: U.int(c.priority, 0), last: U.num(c.last_assigned_ms, 0), id: U.str(c.counselor_id) });
    }
    eligible.sort((a, b) => {
      if (a.load !== b.load) return a.load - b.load;
      if (a.priority !== b.priority) return b.priority - a.priority;
      if (a.last !== b.last) return a.last - b.last;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return { counselor: eligible.length ? eligible[0].counselor : null, load: eligible.length ? eligible[0].load : null, candidates: eligible.map((x) => ({ counselor_id: x.id, load: x.load, capacity: x.capacity, priority: x.priority })), reason: eligible.length ? 'ok' : (list.length ? 'no_program_match' : 'no_active_counselors') };
  }

  function slaMs(nowMs, hours) {
    return nowMs + U.num(hours, 4) * 60 * 60 * 1000;
  }

  function buildAssignment(input) {
    const now = input.nowMs === undefined ? Date.now() : input.nowMs;
    const studentId = U.str(input.student && (input.student.student_id || input.student.wa_chat_id));
    const counselorId = U.str(input.counselor && input.counselor.counselor_id);
    return {
      assignment_id: 'asg_' + (studentId || 'unknown').replace(/[^a-zA-Z0-9]/g, '').slice(-24) + '_' + now.toString(36),
      student_id: studentId,
      conversation_id: U.str(input.conversationId || (input.student && input.student.wa_chat_id) || studentId),
      counselor_id: counselorId,
      program: U.str(input.program || (input.student && input.student.target_program)),
      status: 'assigned',
      reason: U.str(input.reason || 'auto'),
      assigned_by: U.str(input.assignedBy || 'auto'),
      assigned_at_ms: now,
      sla_due_ms: slaMs(now, input.slaHours),
      closed_at_ms: 0,
      notes: U.str(input.notes),
      created_at: U.iso(now),
      version: 0
    };
  }

  function buildQueued(input) {
    const now = input.nowMs === undefined ? Date.now() : input.nowMs;
    const studentId = U.str(input.student && (input.student.student_id || input.student.wa_chat_id));
    return {
      assignment_id: 'que_' + (studentId || 'unknown').replace(/[^a-zA-Z0-9]/g, '').slice(-24) + '_' + now.toString(36),
      student_id: studentId,
      conversation_id: U.str(input.conversationId || (input.student && input.student.wa_chat_id) || studentId),
      counselor_id: '',
      program: U.str(input.program || (input.student && input.student.target_program)),
      status: 'queued',
      reason: U.str(input.reason || 'waiting_for_counselor'),
      assigned_by: U.str(input.assignedBy || 'auto'),
      assigned_at_ms: now,
      sla_due_ms: slaMs(now, input.slaHours),
      closed_at_ms: 0,
      notes: U.str(input.notes),
      created_at: U.iso(now),
      version: 0
    };
  }

  function assignForStudent(input) {
    const student = input.student || {};
    const studentId = U.str(student.student_id || student.wa_chat_id);
    const existing = activeForStudent(input.assignments || [], studentId);
    // A settled assignment (assigned/active) is final: never duplicate it.
    const settled = existing.filter((a) => ACTIVE_STATUSES.indexOf(U.str(a.status)) > -1);
    if (settled.length) return { action: 'existing', assignment: settled[0], existing: settled };
    // A queued row is not final. It waits for a counselor and, once one is
    // available, is promoted in place so the sweeper cannot leave a stale twin.
    const queued = existing.filter((a) => U.str(a.status) === 'queued');
    const pick = selectCounselor({
      counselors: input.counselors,
      assignments: input.assignments,
      program: student.target_program || input.program,
      excludeIds: input.excludeIds,
      excludeEmails: input.excludeEmails
    });
    if (!pick.counselor) {
      if (queued.length) {
        // Still no counselor: keep the one waiting row instead of inserting another.
        return { action: 'existing', assignment: Object.assign({}, queued[0], { reason: pick.reason }), reason: pick.reason, candidates: pick.candidates, queued: true };
      }
      return { action: 'queue', assignment: buildQueued({ student: student, conversationId: input.conversationId, program: input.program, nowMs: input.nowMs, reason: pick.reason, slaHours: input.slaHours }), reason: pick.reason, candidates: pick.candidates };
    }
    const assignment = buildAssignment({ student: student, counselor: pick.counselor, conversationId: input.conversationId, program: input.program, nowMs: input.nowMs, assignedBy: input.assignedBy, slaHours: input.slaHours, reason: U.str(input.reason || 'auto') });
    const base = queued[0];
    if (base) {
      assignment.assignment_id = U.str(base.assignment_id) || assignment.assignment_id;
      assignment.conversation_id = U.str(base.conversation_id) || assignment.conversation_id;
      assignment.created_at = U.str(base.created_at) || assignment.created_at;
      assignment.version = U.int(base.version, 0);
    }
    return {
      action: 'assign',
      counselor: pick.counselor,
      load: pick.load,
      assignment: assignment,
      promoted: !!base,
      previous_assignment_id: base ? U.str(base.assignment_id) : '',
      candidates: pick.candidates
    };
  }

  function simulateBatch(input) {
    const now = input.nowMs === undefined ? Date.now() : input.nowMs;
    const counselors = (input.counselors || []).slice();
    const virtual = (input.assignments || []).slice();
    const assigned = [];
    const queued = [];
    for (const item of input.students || []) {
      const result = assignForStudent({
        student: item,
        counselors: counselors,
        assignments: virtual,
        program: item.target_program,
        excludeIds: input.excludeIds,
        excludeEmails: input.excludeEmails,
        nowMs: now,
        slaHours: input.slaHours
      });
      if (result.action === 'assign') {
        virtual.push(result.assignment);
        assigned.push(result);
      } else if (result.action === 'queue') {
        queued.push(result);
      }
    }
    return { assigned: assigned, queued: queued };
  }

  function lockPlan(input) {
    const now = input.nowMs === undefined ? Date.now() : input.nowMs;
    const ttl = U.num(input.ttlSec, 90) * 1000;
    const row = input.lockRow || null;
    const owner = U.str(input.owner) || 'unknown';
    if (!row || !U.str(row.conversation_id)) {
      // No lock row yet: claim it by inserting a row that already holds the
      // lease, at version 1. EG · 05 inserts it and then verifies ownership;
      // it must never fall through to the contention queue.
      const version = 1;
      return {
        acquired: true,
        needsInsert: true,
        lock_id: LOCK_ID,
        owner: owner,
        version: version,
        lease_expires_ms: now + ttl,
        filters: [
          { keyName: 'conversation_id', condition: 'eq', keyValue: LOCK_ID },
          { keyName: 'version', condition: 'eq', keyValue: version }
        ],
        columns: {
          assignment_lease_owner: owner,
          assignment_lease_expires_ms: now + ttl,
          version: version
        }
      };
    }
    const currentVersion = U.int(row.version, 0);
    const expires = U.num(row.assignment_lease_expires_ms, 0);
    const currentOwner = U.str(row.assignment_lease_owner);
    if (expires > now && currentOwner && currentOwner !== owner) {
      return { acquired: false, needsInsert: false, lock_id: LOCK_ID, owner: currentOwner, version: currentVersion, lease_expires_ms: expires, reason: 'busy' };
    }
    return {
      acquired: true,
      needsInsert: false,
      lock_id: LOCK_ID,
      owner: owner,
      version: currentVersion + 1,
      lease_expires_ms: now + ttl,
      filters: [
        { keyName: 'conversation_id', condition: 'eq', keyValue: LOCK_ID },
        { keyName: 'version', condition: 'eq', keyValue: currentVersion }
      ],
      columns: {
        assignment_lease_owner: owner,
        assignment_lease_expires_ms: now + ttl,
        version: currentVersion + 1
      }
    };
  }

  function releasePlan(input) {
    const owner = U.str(input.owner);
    const version = U.int(input.version, 0);
    return {
      filters: [
        { keyName: 'conversation_id', condition: 'eq', keyValue: LOCK_ID },
        { keyName: 'version', condition: 'eq', keyValue: version },
        { keyName: 'assignment_lease_owner', condition: 'eq', keyValue: owner }
      ],
      columns: {
        assignment_lease_owner: '',
        assignment_lease_expires_ms: 0,
        version: version + 1
      }
    };
  }

  function lockReleaseFilters(nowMs) {
    return [
      { keyName: 'conversation_id', condition: 'eq', keyValue: LOCK_ID },
      { keyName: 'assignment_lease_expires_ms', condition: 'lt', keyValue: nowMs }
    ];
  }

  EG.assignment = {
    LOCK_ID, ACTIVE_STATUSES, PENDING_STATUSES, programsOf, languagesOf, counts,
    activeForStudent, selectCounselor, buildAssignment, buildQueued,
    assignForStudent, simulateBatch, lockPlan, releasePlan, lockReleaseFilters
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.assignment;
})(typeof globalThis !== 'undefined' ? globalThis : this);

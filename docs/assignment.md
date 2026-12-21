# Counselor assignment

`EG · 05 Assign` is the only workflow that creates a counselor assignment. It is deliberately serial.

## 1. Why a global lock

Data Tables have:

- no transactions,
- no unique constraints,
- no atomic increment,
- no row-level `SELECT … FOR UPDATE`.

A naive “read workload, then insert” can over-assign the same counselor from two concurrent conversations. The fix is one **global CAS lock row** in `eg_conversations`:

```text
conversation_id = "__assignment_lock__"
assignment_lease_owner = execution id
assignment_lease_expires_ms = now + 90s
version = N
```

Every assignment attempt:

1. Reads the lock row.
2. If the row is **missing**, inserts it already holding the lease at `version = 1` and verifies ownership. A missing row is never treated as "busy".
3. If a live lease exists for another owner → queue and return `busy`.
4. Else `UPDATE ... WHERE conversation_id = '__assignment_lock__' AND version = N`
   set owner/expiry/version = N+1.
5. Read the returned row and verify owner + version. If it lost the CAS → queue.
6. Do the assignment while holding the lease.
7. Release with `WHERE conversation_id = lock AND version = N+1 AND owner = execution`.
8. A crash leaves the lease; it expires after `EG_ASSIGN_LOCK_TTL_SEC` (90 s) and `EG · 07 Sweeper` clears it.

This serialises workload selection and inserts across all conversations.

## 2. Workload source of truth

`eg_counselors.active_assignments` is a **display cache**. It is not used for the decision.

The assign workflow reads all `eg_assignments` rows and counts those with status `assigned` or `active` per counselor. This avoids lost updates and stale counters. Queued rows do not count.

## 3. Candidate filter

A counselor is eligible when:

- `active = true`;
- `programs` (JSON array) is empty, includes `*` or `ALL`, or includes the student's programme.

`max_capacity` is **not checked**. Students are distributed evenly, one by one, by the load sort below; a counselor with an open capacity field of 0 is still eligible.

## 4. Ordering

Sort eligible candidates by:

1. **lowest active assignment count** (workload);
2. **highest `priority`**;
3. **oldest `last_assigned_ms`** (round-robin);
4. `counselor_id` ascending (deterministic final tie-break).

The winner gets one new `eg_assignments` row with `status=assigned`, `assigned_by=auto`, `assigned_at_ms`, `sla_due_ms = now + EG_ASSIGN_SLA_HOURS`.

## 5. Existing assignments

Before selecting, the workflow checks whether the student already has an assignment with status `assigned`, `active`, or `queued`.

- `assigned` / `active` → return it; do not insert another.
- Only a `queued` row exists → run selection. If a counselor is now eligible, **promote that same row** to `assigned` (same `assignment_id`, `created_at`, `version`) instead of creating a second row.
- Only a `queued` row exists and still no eligible counselor → return that row unchanged (no duplicate queue insert).

This is what prevents double assignment per student and stops the sweeper creating a second row on every retry.

## 6. No eligible counselor

If no candidate exists (no active counselor, or none handles the programme):

- create a queued row (`status=queued`, empty `counselor_id`, reason);
- set the student `assignment_status=queued`;
- return `action=queue`.

The conversation remains `advising`.

`EG · 07 Sweeper` every minute:

1. Releases expired locks.
2. Takes the oldest queued row.
3. Calls `EG · 05` with its `assignment_id`.
4. If assigned, sends `counselor_assigned`.
5. If still no eligible counselor, leaves it queued.

One queued item per minute is intentional. A small serial worker is safer than parallel assignment without transactions.

## 7. Lock contention

If the global lock is held:

- the student is queued (unless a queued row already exists);
- the orchestrator replies “a counselor will be assigned shortly”;
- the sweeper retries.

The lock is never held across a WhatsApp send. It covers only the read/select/insert/release section.

## 8. Admin override

`EG · 09 Admin` command `assign`:

```json
{ "command": "assign", "chatId": "8801...@c.us", "counselorId": "CNS-REAL-1", "note": "manager decision" }
```

It bypasses the lock (capacity is not a constraint), inserts an assignment with `assigned_by=admin`, updates the student and sets the conversation to `assigned`. Use it for deliberate overrides, not normal traffic.

## 8.1 Complex-question handoff

When an **unassigned** lead asks something the bot cannot answer, or messages off-topic, the orchestrator hands the lead to the complex-question counselor.

- The counselor is resolved from `eg_counselors` by `EG_COMPLEX_COUNSELOR_EMAIL` (default `nusrat@example.com`, Nusrat Jahan).
- That counselor is excluded from automatic rotation; manual/admin assignment to them still works.
- If no usable phone is known, the bot asks twice. After the second unanswered ask it hands over with the chat id and `phone not provided`.
- `EG · 05` writes an explicit assignment (`assigned_by=handoff`, `reason=complex_question`) only when the student has no settled assignment.
- `EG · 13` sends the counselor the phone, the exact question and the brief.
- The conversation becomes `human` with `pause_reason=nusrat_handoff` and `paused_until_ms=0`; the paused handler stays silent.
- If the assignment lock is busy, or the named counselor cannot be resolved, the chat falls back to a normal counselor handoff instead of pausing with a false Nusrat claim.

If the lead **already has an assigned counselor**, the bot does not reassign and does not reply. `EG · 13` sends the owner a `wrong_channel` brief containing the question and asks them to follow up with the student. The chat is paused with `pause_reason=wrong_channel`.

## 9. Schema

`eg_assignments`:

| Field | Meaning |
|---|---|
| `assignment_id` | Unique business key |
| `student_id`, `conversation_id` | |
| `counselor_id` | Empty while queued |
| `program` | Programme at assignment time |
| `status` | queued / assigned / active / closed / reassigned / cancelled |
| `reason` | auto, lock_busy, no_program_match, admin_override, complex_question, … |
| `assigned_by` | auto / sweeper / admin / handoff |
| `assigned_at_ms`, `sla_due_ms`, `closed_at_ms` | Epoch ms |
| `notes` | |
| `created_at`, `version` | |

History is preserved. To end an assignment, set `status=closed` and `closed_at_ms`; do not delete the row.

## 10. Failure modes

| Failure | Result |
|---|---|
| Lock row missing | created in the same execution and the lock is taken; never queued as `lock_busy` |
| Lock insert fails | workflow error, visible in executions (no silent queue) |
| CAS lost | `busy`; queued; sweeper retries |
| No counselor | queued |
| Student row missing | error; no assignment |
| Crash after insert, before release | lock expires in 90 s; sweeper clears; the assignment row already exists and the next call returns `existing` |
| Duplicate call for the same student | returns `existing`; no second row |

## 11. Tests

`tests/assignment.test.cjs` covers workload, priority, round-robin, programme mismatch, ignored capacity, inactive counselors, existing assignment, queue creation, lock CAS, expired lock, release filters and even batch distribution.

```powershell
node --test tests/assignment.test.cjs
```

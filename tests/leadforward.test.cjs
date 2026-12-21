const test = require('node:test');
const assert = require('node:assert/strict');

require('../lib/util.cjs');
const lf = require('../lib/leadforward.cjs');

const STUDENT = {
  student_id: '8801700000101',
  wa_chat_id: '8801700000101',
  full_name: 'Rafiul Islam',
  phone: '01700000101',
  email: 'rafiul@example.com',
  date_of_birth: '2003-08-15',
  gender: 'male',
  target_program: 'BACHELOR',
  programme_field: 'Computer Science',
  target_intake: '2027-03',
  last_education: 'HSC',
  graduation_year: 2021,
  gpa: 4.5,
  gpa_scale: 5,
  english_test: 'IELTS',
  english_score: 6.5,
  eligibility_status: 'ELIGIBLE',
  assigned_counselor_id: 'CNS-SAMPLE-1',
  assignment_status: 'assigned'
};

const CONVERSATION = { conversation_id: '8801700000101', language: 'en' };
const OPTIONS = {
  nowMs: Date.parse('2026-11-29T10:00:00Z'),
  sourceRef: 'whatsapp',
  campaign: 'korea-2027',
  branchRef: 'dhaka-main',
  collectedByRef: 'wa-bot',
  token: 'test-token',
  includeMeta: true
};

function payload(overrides) {
  return lf.buildLeadPayload(Object.assign({
    student: STUDENT,
    conversation: CONVERSATION,
    eligibility: { category: 'ELIGIBLE' },
    assignment: { counselor_id: 'CNS-SAMPLE-1', status: 'assigned', assignment_id: 'ASG-1' },
    counselor: { name: 'Sample Counselor' },
    options: OPTIONS
  }, overrides || {}));
}

// ---------------------------------------------------------------------------
// phone
// ---------------------------------------------------------------------------
test('phone normalization handles local, international and WhatsApp ids', () => {
  assert.equal(lf.normalizePhone('01700000101').normalized, '8801700000101');
  assert.equal(lf.normalizePhone('01700000101').phone, '+8801700000101');
  assert.equal(lf.normalizePhone('+880 1700-000101').normalized, '8801700000101');
  assert.equal(lf.normalizePhone('008801700000101').normalized, '8801700000101');
  assert.equal(lf.normalizePhone('8801700000101@c.us').normalized, '8801700000101');
  assert.equal(lf.normalizePhone('1700000101').normalized, '8801700000101');
});

test('phone normalization rejects empty and short values', () => {
  assert.equal(lf.normalizePhone('').ok, false);
  assert.equal(lf.normalizePhone('').reason, 'empty');
  assert.equal(lf.normalizePhone('12345').ok, false);
  assert.equal(lf.normalizePhone('12345').reason, 'length');
});

// ---------------------------------------------------------------------------
// reference
// ---------------------------------------------------------------------------
test('reference is at most 24 chars, unique-looking and stable across retries', () => {
  const a = lf.referenceFor({ studentId: '8801700000101', program: 'BACHELOR', intake: '2027-03', nowMs: OPTIONS.nowMs });
  const b = lf.referenceFor({ studentId: '8801700000101', program: 'BACHELOR', intake: '2027-03', nowMs: OPTIONS.nowMs + 60000 });
  assert.equal(a, b, 'same logical lead must keep the same reference');
  assert.ok(a.length <= 24, a);
  assert.match(a, /^EG-[A-Z0-9]+$/);

  const other = lf.referenceFor({ studentId: '8801700000102', program: 'BACHELOR', intake: '2027-03', nowMs: OPTIONS.nowMs });
  assert.notEqual(a, other);

  const nextMonth = lf.referenceFor({ studentId: '8801700000101', program: 'BACHELOR', intake: '2027-03', nowMs: Date.parse('2026-12-02T00:00:00Z') });
  assert.notEqual(a, nextMonth);
});

test('an explicit reference wins but is capped at 24 chars', () => {
  const ref = lf.referenceFor({ reference: 'crm-2026-000000000000000000001' });
  assert.equal(ref.length, 24);
  assert.ok(ref.startsWith('CRM-'));
});

// ---------------------------------------------------------------------------
// payload mapping
// ---------------------------------------------------------------------------
test('payload maps the student onto the leads columns with defaults', () => {
  const p = payload();
  assert.equal(p.reference.length, 24);
  assert.equal(p.full_name, 'Rafiul Islam');
  assert.equal(p.phone, '+8801700000101');
  assert.equal(p.phone_normalized, '8801700000101');
  assert.equal(p.alternate_phone, null);
  assert.equal(p.email, 'rafiul@example.com');
  assert.equal(p.date_of_birth, '2003-08-15');
  assert.equal(p.gender, undefined, 'gender is no longer collected');
  assert.equal(p.qualification_status, 'pending');
  assert.equal(p.current_status, 'new');
  assert.equal(p.priority, 'normal');
  assert.equal(p.lead_quality, null, 'eligible leads stay unqualified until a human decides');
  assert.equal(p.source_id, null);
  assert.equal(p.source_ref, 'whatsapp');
  assert.equal(p.whatsapp_id, '8801700000101', 'the chat id is what the CRM appends to the notes');
  assert.equal(p.branch_id, null);
  assert.equal(p.branch_ref, 'dhaka-main');
  assert.equal(p.collected_by, null);
  assert.equal(p.collected_by_ref, 'wa-bot');
  assert.equal(p.campaign, 'korea-2027');
  assert.equal(p.interest, "Bachelor's degree · Computer Science");
  assert.equal(p.collected_at, '2026-11-29T10:00:00.000Z');
});

test('payload derives lead_quality only for negative or review outcomes', () => {
  assert.equal(payload({ eligibility: { category: 'NOT_ELIGIBLE' } }).lead_quality, 'cold');
  assert.equal(payload({ eligibility: { category: 'COUNSELOR_REVIEW' } }).lead_quality, 'warm');
  assert.equal(payload({ eligibility: { category: 'ELIGIBLE' }, student: Object.assign({}, STUDENT, { eligibility_status: '' }) }).lead_quality, null);
});

test('payload keeps FK ids when supplied and resolves refs otherwise', () => {
  const p = payload({ options: Object.assign({}, OPTIONS, { sourceId: 3, branchId: 7, collectedById: 12 }) });
  assert.equal(p.source_id, 3);
  assert.equal(p.branch_id, 7);
  assert.equal(p.collected_by, 12);
});

test('payload notes carry the human-readable provenance', () => {
  const p = payload();
  assert.match(p.notes, /Rafiul|WhatsApp lead/);
  assert.match(p.notes, /Bachelor's degree/);
  assert.match(p.notes, /GPA 4.5\/5/);
  assert.match(p.notes, /IELTS 6.5/);
  assert.match(p.notes, /CNS-SAMPLE-1/);
  assert.ok(p.notes.length <= lf.LIMITS.notes);
});

test('payload interest is truncated to 160 characters', () => {
  const p = payload({ student: Object.assign({}, STUDENT, { programme_field: 'X'.repeat(400) }) });
  assert.equal(p.interest.length, 160);
});

test('meta can be switched off for strict receivers', () => {
  const p = payload({ options: Object.assign({}, OPTIONS, { includeMeta: false }) });
  assert.equal(p.meta, undefined);
});

test('whatsapp_id falls back to the normalised phone and never exceeds its column', () => {
  const noChat = payload({ conversation: {} });
  assert.equal(noChat.whatsapp_id, '8801700000101');

  const explicit = payload({ options: Object.assign({}, OPTIONS, { whatsappId: 'X'.repeat(400) }) });
  assert.equal(explicit.whatsapp_id.length, lf.LIMITS.whatsapp_id);
});

test('branch_ref is capped at the branches.code width so it cannot bounce at the receiver', () => {
  const p = payload({ options: Object.assign({}, OPTIONS, { branchRef: 'X'.repeat(50) }) });

  assert.equal(p.branch_ref.length, 20);
  assert.equal(lf.validatePayload(p, { nowMs: OPTIONS.nowMs }).ok, true);
});

test('branch_ref accepts the uppercase branch codes the portal stores', () => {
  for (const code of ['BD', 'KR', 'dhaka-main']) {
    const p = payload({ options: Object.assign({}, OPTIONS, { branchRef: code }) });
    assert.equal(lf.validatePayload(p, { nowMs: OPTIONS.nowMs }).ok, true, code);
    assert.equal(p.branch_ref, code);
  }
});

// ---------------------------------------------------------------------------
// validation
// ---------------------------------------------------------------------------
test('a well-formed payload passes validation', () => {
  const result = lf.validatePayload(payload(), { nowMs: OPTIONS.nowMs });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});

test('validation rejects missing name, phone and reference', () => {
  const result = lf.validatePayload({ reference: '', full_name: '', phone: '', phone_normalized: '' });
  assert.equal(result.ok, false);
  const fields = result.errors.map((e) => e.field);
  for (const f of ['reference', 'full_name', 'phone', 'phone_normalized']) assert.ok(fields.includes(f), f);
});

test('validation rejects a malformed email, dob and phone mismatch', () => {
  const p = payload();
  p.email = 'not-an-email';
  p.date_of_birth = '15/08/2003';
  p.phone_normalized = '8809999999999';
  const result = lf.validatePayload(p, { nowMs: OPTIONS.nowMs });
  const byField = {};
  for (const e of result.errors) byField[e.field] = e.rule;
  assert.equal(byField.email, 'email');
  assert.equal(byField.date_of_birth, 'date');
  assert.equal(byField.phone_normalized, 'mismatch');
});

test('validation rejects an over-long reference and a bad slug', () => {
  const p = payload();
  p.reference = 'EG-' + 'A'.repeat(30);
  p.source_ref = 'WhatsApp India';
  const result = lf.validatePayload(p, { nowMs: OPTIONS.nowMs });
  const fields = result.errors.map((e) => e.field);
  assert.ok(fields.includes('reference'));
  assert.ok(fields.includes('source_ref'));
});

test('unknown enum values warn by default and fail in strict mode', () => {
  const p = payload();
  p.priority = 'whenever';
  const loose = lf.validatePayload(p, { nowMs: OPTIONS.nowMs });
  assert.equal(loose.ok, true);
  assert.ok(loose.warnings.some((w) => w.field === 'priority'));
  const strict = lf.validatePayload(p, { nowMs: OPTIONS.nowMs, strictEnums: true });
  assert.equal(strict.ok, false);
  assert.ok(strict.errors.some((e) => e.field === 'priority'));
});

test('negative or zero FK ids are rejected', () => {
  const p = payload();
  p.source_id = 0;
  p.branch_id = -2;
  const result = lf.validatePayload(p, { nowMs: OPTIONS.nowMs });
  const fields = result.errors.map((e) => e.field);
  assert.ok(fields.includes('source_id'));
  assert.ok(fields.includes('branch_id'));
});

// ---------------------------------------------------------------------------
// headers
// ---------------------------------------------------------------------------
test('request headers carry bearer auth, reference and idempotency key', () => {
  const p = payload();
  const key = lf.idempotencyKey(p);
  const headers = lf.requestHeaders({ token: 'abc', reference: p.reference, source: 'whatsapp', idempotencyKey: key });
  assert.equal(headers.Authorization, 'Bearer abc');
  assert.equal(headers['X-EG-Reference'], p.reference);
  assert.equal(headers['Idempotency-Key'], key);
  assert.equal(headers.Accept, 'application/json');
});

test('idempotency key is stable for the same logical lead', () => {
  const a = lf.idempotencyKey(payload());
  const b = lf.idempotencyKey(payload());
  assert.equal(a, b);
  assert.match(a, /^eg-[0-9a-f]{16}$/);
});

test('request headers omit Authorization when no token is configured', () => {
  const headers = lf.requestHeaders({ reference: 'EG-1', idempotencyKey: 'k' });
  assert.equal(headers.Authorization, undefined);
});

// ---------------------------------------------------------------------------
// response classification
// ---------------------------------------------------------------------------
test('201 and 200 are created unless the body says duplicate', () => {
  assert.equal(lf.classifyResponse({ status: 201, body: { data: { id: 42 } } }).outcome, 'created');
  assert.equal(lf.classifyResponse({ status: 201, body: { data: { id: 42 } } }).leadId, '42');
  assert.equal(lf.classifyResponse({ status: 200, body: { duplicate: true, id: 7 } }).outcome, 'duplicate');
  assert.equal(lf.classifyResponse({ status: 200, body: { status: 'duplicate', reference: 'EG-1' } }).outcome, 'duplicate');
});

test('409 is a duplicate only when the body says so', () => {
  assert.equal(lf.classifyResponse({ status: 409, body: { duplicate: true } }).outcome, 'duplicate');
  assert.equal(lf.classifyResponse({ status: 409, body: { message: 'conflict' } }).outcome, 'conflict');
  assert.equal(lf.classifyResponse({ status: 409, body: { message: 'conflict' } }).retryable, false);
});

test('422 exposes Laravel field errors and is not retryable', () => {
  const r = lf.classifyResponse({
    status: 422,
    body: { message: 'The given data was invalid.', errors: { phone: ['The phone has already been taken.'] } }
  });
  assert.equal(r.outcome, 'validation_error');
  assert.equal(r.retryable, false);
  assert.ok(r.fieldErrors.phone[0].includes('already been taken'));
});

test('auth, missing endpoint and client errors are terminal', () => {
  for (const status of [401, 403, 404, 405, 400]) {
    const r = lf.classifyResponse({ status, body: {} });
    assert.equal(r.retryable, false, String(status));
  }
  assert.equal(lf.classifyResponse({ status: 401, body: {} }).outcome, 'auth_error');
  assert.equal(lf.classifyResponse({ status: 404, body: {} }).outcome, 'endpoint_missing');
});

test('429, 408, 5xx and network failures are retryable', () => {
  assert.equal(lf.classifyResponse({ status: 429, body: {}, headers: { 'retry-after': '7' } }).outcome, 'rate_limited');
  assert.equal(lf.classifyResponse({ status: 429, body: {}, headers: { 'retry-after': '7' } }).retryAfterMs, 7000);
  assert.equal(lf.classifyResponse({ status: 408, body: {} }).outcome, 'timeout');
  assert.equal(lf.classifyResponse({ status: 503, body: {} }).outcome, 'server_error');
  assert.equal(lf.classifyResponse({ status: 503, body: {} }).retryable, true);
  assert.equal(lf.classifyResponse({ status: 0 }).outcome, 'network_error');
  assert.equal(lf.classifyResponse({ status: 0 }).retryable, true);
});

test('a string body is parsed', () => {
  const r = lf.classifyResponse({ status: 201, body: JSON.stringify({ data: { id: 9, reference: 'EG-9' } }) });
  assert.equal(r.outcome, 'created');
  assert.equal(r.leadId, '9');
  assert.equal(r.reference, 'EG-9');
});

// ---------------------------------------------------------------------------
// retry
// ---------------------------------------------------------------------------
test('retry delay grows exponentially, honours retry-after and stops at max attempts', () => {
  const a = lf.nextRetryMs(1, { seed: 's' });
  const b = lf.nextRetryMs(2, { seed: 's' });
  const c = lf.nextRetryMs(3, { seed: 's' });
  assert.ok(a > 0 && b > a && c > b);
  assert.equal(lf.nextRetryMs(4, { seed: 's', maxAttempts: 4 }), 0);
  assert.equal(lf.nextRetryMs(1, { retryAfterMs: 5000 }), 5000);
});

test('retry delay is capped', () => {
  const d = lf.nextRetryMs(9, { seed: 's', maxAttempts: 20, capMs: 1000, baseMs: 2000, factor: 3, jitterRatio: 0 });
  assert.equal(d, 1000);
  assert.equal(lf.nextRetryMs(1, { retryAfterMs: 120000 }), lf.RETRY.capMs, 'Retry-After must stay inside the wait budget');
});

test('shouldRetry respects retryable and the attempt ceiling', () => {
  assert.equal(lf.shouldRetry({ retryable: true }, 1, { maxAttempts: 3 }), true);
  assert.equal(lf.shouldRetry({ retryable: true }, 3, { maxAttempts: 3 }), false);
  assert.equal(lf.shouldRetry({ retryable: false }, 1, { maxAttempts: 3 }), false);
});

// ---------------------------------------------------------------------------
// sync bookkeeping
// ---------------------------------------------------------------------------
test('sync status maps every outcome to an operator-facing state', () => {
  assert.equal(lf.syncStatus('created'), 'sent');
  assert.equal(lf.syncStatus('duplicate'), 'duplicate');
  assert.equal(lf.syncStatus('validation_error'), 'invalid');
  assert.equal(lf.syncStatus('auth_error'), 'auth_failed');
  assert.equal(lf.syncStatus('server_error'), 'failed');
  assert.equal(lf.syncStatus('skipped'), 'skipped');
});

test('sync rows are stable and carry the full payload snapshot', () => {
  const p = payload();
  const row = lf.buildSyncRow({
    studentId: STUDENT.student_id,
    conversationId: CONVERSATION.conversation_id,
    reference: p.reference,
    idempotencyKey: lf.idempotencyKey(p),
    payload: p,
    status: 'pending',
    attempt: 1,
    nowMs: OPTIONS.nowMs
  });
  assert.equal(row.sync_id, lf.syncId(p.reference));
  assert.equal(row.reference, p.reference);
  assert.equal(JSON.parse(row.payload_json).reference, p.reference);
  assert.equal(row.attempt, 1);
  assert.equal(row.http_status, 0);
  assert.equal(row.created_at, '2026-11-29T10:00:00.000Z');
});

// ---------------------------------------------------------------------------
// gating + one-shot prepare
// ---------------------------------------------------------------------------
test('forwarding is gated on a completed intake with a name and phone', () => {
  assert.equal(lf.shouldForward({ action: 'final', student: STUDENT }).ok, true);
  assert.equal(lf.shouldForward({ action: 'ask', student: STUDENT }).reason, 'action_ask');
  assert.equal(lf.shouldForward({ action: 'final', student: Object.assign({}, STUDENT, { full_name: '' }) }).reason, 'missing_full_name');
  assert.equal(lf.shouldForward({ action: 'final', student: STUDENT, enabled: false }).reason, 'disabled');
  assert.equal(lf.shouldForward({ action: 'human', student: STUDENT, actions: ['final', 'human'] }).ok, true);
});

test('an over-30 rejection is never forwarded to the CRM', () => {
  const out = lf.shouldForward({
    action: 'final',
    student: STUDENT,
    eligibility: { category: 'Not Eligible', reasons: ['age_above'] }
  });
  assert.deepEqual(out, { ok: false, reason: 'age_above' });
});

test('prepare returns payload, validation, headers and a pending row in one call', () => {
  const out = lf.prepare({
    student: STUDENT,
    conversation: CONVERSATION,
    eligibility: { category: 'ELIGIBLE' },
    assignment: { counselor_id: 'CNS-SAMPLE-1', status: 'assigned' },
    options: OPTIONS
  });
  assert.equal(out.validation.ok, true);
  assert.equal(out.headers.Authorization, 'Bearer test-token');
  assert.equal(out.row.status, 'pending');
  assert.equal(out.maxAttempts, lf.RETRY.maxAttempts);
  assert.equal(out.payload.reference, out.row.reference);
});

test('prepare marks the row invalid when validation fails', () => {
  const out = lf.prepare({ student: { full_name: '' }, options: OPTIONS });
  assert.equal(out.validation.ok, false);
  assert.equal(out.row.status, 'invalid');
  assert.match(out.row.error, /full_name/);
});

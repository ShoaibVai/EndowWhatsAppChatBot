// ============================================================================
//  Lead forwarding — sender side of the outbound POST integration.
//
//  This module is pure: it never performs I/O. It maps an internal EG student
//  + conversation onto the target `leads` table, validates the payload with the
//  same rules the receiving Laravel endpoint enforces, classifies the response,
//  and plans the retry. The n8n HTTP node does the actual call.
//
//  No Node APIs: it is injected into Code nodes by tools/build-workflows.mjs.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  // -------------------------------------------------------------------------
  //  Contract constants — keep in sync with docs/lead-forwarding.md
  // -------------------------------------------------------------------------
  const LIMITS = {
    reference: 24,
    full_name: 255,
    phone: 32,
    phone_normalized: 32,
    alternate_phone: 32,
    email: 255,
    date_of_birth: 10,
    source_details: 255,
    whatsapp_id: 255,
    campaign: 255,
    interest: 160,
    counselor_category: 255,
    notes: 5000,
    ref: 100,
    branch_ref: 20
  };

  const ENUMS = {
    qualification_status: ['pending', 'qualified', 'rejected', 'duplicate', 'not_eligible', 'contacted'],
    lead_quality: ['hot', 'warm', 'cold', 'unqualified'],
    current_status: ['new', 'contacted', 'follow_up', 'converted', 'lost', 'invalid'],
    priority: ['low', 'normal', 'high', 'urgent']
  };

  const DEFAULTS = {
    qualification_status: 'pending',
    current_status: 'new',
    priority: 'normal'
  };

  const RETRY = {
    maxAttempts: 4,
    baseMs: 2000,
    factor: 2,
    capMs: 60000,
    jitterRatio: 0.2
  };

  const PROGRAM_LABELS = {
    EAP: 'English for Academic Purposes',
    KLP: 'Korean Language Program',
    BACHELOR: "Bachelor's degree",
    MASTER: "Master's degree",
    PHD: 'PhD'
  };

  // -------------------------------------------------------------------------
  //  small helpers
  // -------------------------------------------------------------------------
  function limit(n) {
    return n === undefined || n === null ? null : Number(n);
  }

  function clean(v, max) {
    const s = U.str(v).replace(/\s+/g, ' ').trim();
    return max ? s.slice(0, max) : s;
  }

  function nullable(v, max) {
    const s = clean(v, max);
    return s ? s : null;
  }

  function asIntOrNull(v) {
    const n = U.int(v, null);
    return n === null || n <= 0 ? null : n;
  }

  function isoOrNull(v) {
    const s = U.str(v);
    if (!s) return null;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function dateOnly(v) {
    const s = U.str(v);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  // Deterministic pseudo-random in [0,1) so a retry plan is reproducible.
  function seededUnit(seed) {
    const h = U.hash(String(seed));
    return parseInt(h, 16) / 0xffffffff;
  }

  // -------------------------------------------------------------------------
  //  phone
  // -------------------------------------------------------------------------
  // WhatsApp chat ids arrive as "8801700000101@c.us" or "+880 1700-000101".
  // The target keeps a raw `phone` plus a digits-only `phone_normalized`.
  function normalizePhone(raw, opts) {
    const options = opts || {};
    const defaultCountry = U.digits(options.defaultCountry || '880') || '880';
    const digits = U.digits(raw);
    if (!digits) return { ok: false, reason: 'empty', phone: '', normalized: '' };

    let n = digits;
    if (n.slice(0, 2) === '00') n = n.slice(2);
    if (n.charAt(0) === '0' && n.length >= 9 && n.length <= 11) n = defaultCountry + n.slice(1);
    else if (n.length === 10 && n.charAt(0) === '1') n = defaultCountry + n;

    if (n.length < 8 || n.length > 15) {
      return { ok: false, reason: 'length', phone: '', normalized: n };
    }
    return { ok: true, reason: '', phone: '+' + n, normalized: n, e164: '+' + n };
  }

  // -------------------------------------------------------------------------
  //  reference — unique, <= 24 chars, stable across retries
  // -------------------------------------------------------------------------
  // Seed excludes the conversation id on purpose: the same person asking again
  // about the same programme/intake in the same month is one lead, not two.
  function referenceFor(input) {
    const opts = input || {};
    const explicit = U.str(opts.reference);
    if (explicit) return explicit.slice(0, LIMITS.reference).toUpperCase();

    const at = opts.nowMs === undefined ? Date.now() : Number(opts.nowMs);
    const month = new Date(at).toISOString().slice(0, 7);
    const seed = [
      U.str(opts.studentId || opts.phoneNormalized || 'unknown'),
      U.str(opts.program).toUpperCase(),
      U.str(opts.intake),
      month
    ].join('|');

    const a = U.hash(seed);
    const b = U.hash('b:' + seed + ':' + a);
    const c = U.hash('c:' + seed + ':' + b);
    const body = (a + b + c).toUpperCase().slice(0, LIMITS.reference - 3);
    return 'EG-' + body;
  }

  // Idempotency-Key is sent as a header so the receiver can de-duplicate even
  // if the reference check races. Stable for the same logical lead.
  function idempotencyKey(payload) {
    const p = payload || {};
    // The key must change when the enquiry changes, or a receiver that checks
    // Idempotency-Key before reference will replay the old response and never
    // merge the update. It stays stable for an unchanged payload, so retries
    // are still byte-identical.
    const seed = [p.reference, p.phone_normalized, p.interest, p.campaign, contentHash(p)].join('|');
    return 'eg-' + U.hash(seed) + U.hash('k:' + seed);
  }

  // A stable fingerprint of the enquiry, used to decide whether a previously
  // forwarded lead actually changed. Volatile/derived meta is removed:
  // `collected_at` changes on every call, and the shortlist/handoff brief are
  // recomputed, not student facts. Without this every turn would look "new".
  function contentHash(payload) {
    let clone;
    try { clone = JSON.parse(JSON.stringify(payload || {})); } catch (e) { clone = {}; }
    // `collected_at` exists at the top level and in meta; both change on every
    // call. Shortlist/handoff brief are recomputed, not student facts.
    delete clone.collected_at;
    if (clone && clone.meta && typeof clone.meta === 'object') {
      delete clone.meta.collected_at;
      delete clone.meta.shortlist;
      delete clone.meta.handoff_brief;
    }
    return U.hash(U.stableStringify(clone));
  }

  function isSameEnquiry(existingPayload, newPayload) {
    if (!existingPayload || !newPayload) return false;
    let old = existingPayload;
    if (typeof old === 'string') {
      try { old = JSON.parse(old); } catch (e) { return false; }
    }
    return contentHash(old) === contentHash(newPayload);
  }

  // -------------------------------------------------------------------------
  //  payload mapping
  // -------------------------------------------------------------------------
  function buildLeadPayload(input) {
    const inp = input || {};
    const student = inp.student || {};
    const conversation = inp.conversation || {};
    const eligibility = inp.eligibility || {};
    const assignment = inp.assignment || {};
    const counselor = inp.counselor || {};
    const opts = inp.options || {};
    const nowMs = opts.nowMs === undefined ? Date.now() : Number(opts.nowMs);

    // WhatsApp LID chats ("...@lid") are not phone numbers. Use only a number
    // the student typed; a LID must never become the CRM phone.
    const convId = U.str(conversation.conversation_id || conversation.chatId);
    const isLid = /@lid\s*$/i.test(convId) || /@lid\s*$/i.test(U.str(student.wa_chat_id));
    const rawPhone = U.str(student.phone) || (isLid ? '' : U.str(student.wa_chat_id || convId));
    const phone = normalizePhone(rawPhone, { defaultCountry: opts.defaultCountry });
    const alt = normalizePhone(student.alternate_phone, { defaultCountry: opts.defaultCountry });

    const program = U.str(student.target_program).toUpperCase();
    const field = U.str(student.programme_field);
    const programLabel = PROGRAM_LABELS[program] || program;
    const interest = clean([programLabel, field].filter(Boolean).join(' · '), LIMITS.interest);

    const category = U.str(eligibility.category || student.eligibility_status).toUpperCase();
    let leadQuality = nullable(opts.leadQuality, 16);
    if (!leadQuality && category === 'NOT_ELIGIBLE') leadQuality = 'cold';
    if (!leadQuality && category === 'COUNSELOR_REVIEW') leadQuality = 'warm';

    const reference = referenceFor({
      reference: opts.reference,
      studentId: student.student_id,
      phoneNormalized: phone.normalized,
      program,
      intake: student.target_intake,
      nowMs
    });

    const collectedAt = isoOrNull(opts.collectedAt) || new Date(nowMs).toISOString();

    const payload = {
      reference,
      full_name: clean(student.full_name || student.preferred_name, LIMITS.full_name),
      phone: phone.phone,
      phone_normalized: phone.normalized,
      alternate_phone: alt.ok ? alt.phone : null,
      email: nullable(student.email, LIMITS.email),
      date_of_birth: dateOnly(student.date_of_birth) || null,

      // FK columns: send an id when we have one, otherwise an external ref the
      // receiver resolves against lead_sources / branches / users.
      source_id: asIntOrNull(opts.sourceId),
      source_ref: nullable(opts.sourceRef, LIMITS.ref) || 'whatsapp',
      source_details: nullable(opts.sourceDetails, LIMITS.source_details) || 'WhatsApp · EG lead sync',
      whatsapp_id: nullable(
        opts.whatsappId ||
          conversation.conversation_id ||
          conversation.conversationId ||
          conversation.chatId ||
          student.wa_chat_id ||
          phone.normalized,
        LIMITS.whatsapp_id
      ),
      campaign: nullable(opts.campaign, LIMITS.campaign),
      interest: interest || null,

      collected_by: asIntOrNull(opts.collectedById),
      collected_by_ref: nullable(opts.collectedByRef, LIMITS.ref),
      collected_at: collectedAt,

      qualification_status: DEFAULTS.qualification_status,
      lead_quality: leadQuality,

      current_status: DEFAULTS.current_status,
      priority: DEFAULTS.priority,

      notes: buildNotes({ student, conversation, eligibility, assignment, counselor, reference, category, programLabel, nowMs }),
      branch_id: asIntOrNull(opts.branchId),
      branch_ref: nullable(opts.branchRef, LIMITS.branch_ref)
    };

    if (opts.includeMeta !== false) {
      payload.meta = {
        system: 'endow-whatsapp',
        student_id: U.str(student.student_id),
        conversation_id: U.str(conversation.conversation_id || conversation.chatId || student.wa_chat_id),
        target_program: program,
        target_intake: U.str(student.target_intake),
        programme_field: field,
        eligibility: category,
        counselor_id: U.str(assignment.counselor_id || student.assigned_counselor_id),
        counselor_name: U.str(counselor.name),
        assignment_id: U.str(assignment.assignment_id),
        assignment_status: U.str(assignment.status || student.assignment_status),
        language: U.str(conversation.language),
        source_ref: payload.source_ref,
        collected_at: collectedAt
      };
      // Deterministic shortlist from lib/matcher. Receiver may ignore it; it is
      // included for the counselor view, never as a promise.
      if (Array.isArray(opts.shortlist) && opts.shortlist.length) {
        payload.meta.shortlist = opts.shortlist.slice(0, 5).map((s) => ({
          university: U.str(s.university_name || s.university_key),
          score: Number(s.score || 0),
          bdt_min: s.tuition && s.tuition.bdt_min !== undefined ? s.tuition.bdt_min : null
        }));
      }
      payload.meta.handoff_brief = buildHandoffBrief({
        student: student,
        conversation: conversation,
        eligibility: eligibility,
        assignment: assignment,
        shortlist: opts.shortlist || []
      });
    }

    return payload;
  }

  // A short, deterministic brief the counselor reads before opening the chat.
  // Only values the student supplied and the sheet published; no promise.
  function buildHandoffBrief(parts) {
    const p = parts || {};
    const s = p.student || {};
    const conv = p.conversation || {};
    const el = p.eligibility || {};
    const bits = [];
    bits.push('Name: ' + (U.str(s.full_name) || '—'));
    const programme = [U.str(s.target_program), U.str(s.programme_field), U.str(s.target_intake) ? 'intake ' + U.str(s.target_intake) : ''].filter(Boolean).join(' · ');
    if (programme) bits.push('Programme: ' + programme);
    const edu = [];
    if (U.str(s.highest_education || s.last_education)) edu.push(U.str(s.highest_education || s.last_education));
    if (s.gpa !== null && s.gpa !== undefined && s.gpa !== '') edu.push('GPA ' + s.gpa + (s.gpa_scale ? '/' + s.gpa_scale : ''));
    if (U.str(s.english_test)) edu.push(U.str(s.english_test) + (s.english_score ? ' ' + s.english_score : ''));
    if (edu.length) bits.push('Education: ' + edu.join(' · '));
    if (el.category) bits.push('Preliminary eligibility: ' + U.str(el.category));
    if (Array.isArray(el.shortlist) && el.shortlist.length) {
      bits.push('Shortlist: ' + el.shortlist.slice(0, 3).map((x) => U.str(x.university_name)).filter(Boolean).join('; '));
    }
    if (U.str(conv.language)) bits.push('Language: ' + U.str(conv.language));
    if (U.str(conv.state)) bits.push('Conversation state: ' + U.str(conv.state));
    bits.push('Next step: review the profile and reply in the chat.');
    return bits.join('\n').slice(0, 1200);
  }

  function buildNotes(parts) {
    const p = parts || {};
    const s = p.student || {};
    const lines = ['WhatsApp lead via EG (Endow Global Education).'];
    const programBits = [p.programLabel || U.str(s.target_program), U.str(s.programme_field), U.str(s.target_intake) ? 'intake ' + U.str(s.target_intake) : ''].filter(Boolean);
    if (programBits.length) lines.push('Programme: ' + programBits.join(' · '));
    const eduBits = [];
    if (U.str(s.last_education || s.highest_education)) eduBits.push(U.str(s.last_education || s.highest_education));
    if (s.graduation_year) eduBits.push('year ' + s.graduation_year);
    if (s.gpa !== null && s.gpa !== undefined && s.gpa !== '') eduBits.push('GPA ' + s.gpa + (s.gpa_scale ? '/' + s.gpa_scale : ''));
    if (U.str(s.english_test)) eduBits.push(U.str(s.english_test) + (U.str(s.english_score) ? ' ' + s.english_score : ''));
    if (eduBits.length) lines.push('Education: ' + eduBits.join(' · '));
    if (p.category) lines.push('Eligibility (preliminary): ' + p.category);
    const counselorId = U.str((p.assignment && p.assignment.counselor_id) || s.assigned_counselor_id);
    if (counselorId) lines.push('Counselor: ' + counselorId + (U.str(p.assignment && p.assignment.status) ? ' · ' + U.str(p.assignment.status) : ''));
    const convId = U.str((p.conversation && (p.conversation.conversation_id || p.conversation.chatId)) || s.wa_chat_id || s.student_id);
    if (convId) lines.push('Conversation: ' + convId);
    lines.push('Reference: ' + U.str(p.reference));
    return lines.join('\n').slice(0, LIMITS.notes);
  }

  // -------------------------------------------------------------------------
  //  validation — mirrors the receiver's Laravel rules
  // -------------------------------------------------------------------------
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
  const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/;

  function pushError(errors, field, rule, message) {
    errors.push({ field: field, rule: rule, message: message });
  }

  function validatePayload(payload, opts) {
    const options = opts || {};
    const strictEnums = options.strictEnums === true;
    const p = payload || {};
    const errors = [];
    const warnings = [];

    const required = (field, max) => {
      const v = p[field];
      if (U.isBlank(v)) {
        pushError(errors, field, 'required', field + ' is required');
        return;
      }
      if (max && String(v).length > max) pushError(errors, field, 'max', field + ' exceeds ' + max + ' characters');
    };

    if (U.isBlank(p.reference)) {
      pushError(errors, 'reference', 'required', 'reference is required');
    } else if (String(p.reference).length > LIMITS.reference) {
      pushError(errors, 'reference', 'reference_length', 'reference must be at most 24 characters');
    }
    if (!U.isBlank(p.reference) && !REF_RE.test(String(p.reference))) {
      pushError(errors, 'reference', 'format', 'reference may only contain letters, digits and . _ : -');
    }

    required('full_name', LIMITS.full_name);
    if (!U.isBlank(p.full_name) && clean(p.full_name).length < 2) {
      pushError(errors, 'full_name', 'min', 'full_name must be at least 2 characters');
    }

    required('phone', LIMITS.phone);
    required('phone_normalized', LIMITS.phone_normalized);

    if (!U.isBlank(p.phone)) {
      const norm = normalizePhone(p.phone, { defaultCountry: options.defaultCountry });
      if (!norm.ok) pushError(errors, 'phone', norm.reason || 'format', 'phone is not a valid international number');
      else if (!U.isBlank(p.phone_normalized) && norm.normalized !== U.digits(p.phone_normalized)) {
        pushError(errors, 'phone_normalized', 'mismatch', 'phone_normalized does not match phone');
      }
    }
    if (!U.isBlank(p.phone_normalized) && (U.digits(p.phone_normalized).length < 8 || U.digits(p.phone_normalized).length > 15)) {
      pushError(errors, 'phone_normalized', 'length', 'phone_normalized must be 8-15 digits');
    }

    if (!U.isBlank(p.alternate_phone)) {
      const alt = normalizePhone(p.alternate_phone, { defaultCountry: options.defaultCountry });
      if (!alt.ok) pushError(errors, 'alternate_phone', alt.reason || 'format', 'alternate_phone is not a valid number');
    }

    if (!U.isBlank(p.email) && !EMAIL_RE.test(String(p.email))) {
      pushError(errors, 'email', 'email', 'email is not a valid address');
    }
    if (!U.isBlank(p.email) && String(p.email).length > LIMITS.email) {
      pushError(errors, 'email', 'max', 'email exceeds 255 characters');
    }

    if (!U.isBlank(p.date_of_birth)) {
      const dob = String(p.date_of_birth);
      const d = new Date(dob + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(d.getTime())) {
        pushError(errors, 'date_of_birth', 'date', 'date_of_birth must be YYYY-MM-DD');
      } else {
        const age = U.ageFromDob(dob, options.nowMs === undefined ? Date.now() : options.nowMs);
        if (age === null) pushError(errors, 'date_of_birth', 'range', 'date_of_birth is out of range');
        else if (age < 8) pushError(errors, 'date_of_birth', 'range', 'date_of_birth implies an age below 8');
        else if (d.getTime() > Date.now()) pushError(errors, 'date_of_birth', 'future', 'date_of_birth is in the future');
      }
    }

    // length checks for free text
    const maxes = {
      alternate_phone: LIMITS.alternate_phone,
      source_details: LIMITS.source_details,
      whatsapp_id: LIMITS.whatsapp_id,
      campaign: LIMITS.campaign,
      interest: LIMITS.interest,
      notes: LIMITS.notes,
      source_ref: LIMITS.ref,
      branch_ref: LIMITS.branch_ref,
      collected_by_ref: LIMITS.ref
    };
    for (const field of Object.keys(maxes)) {
      const v = p[field];
      if (!U.isBlank(v) && String(v).length > maxes[field]) {
        pushError(errors, field, 'max', field + ' exceeds ' + maxes[field] + ' characters');
      }
    }

    if (!U.isBlank(p.source_ref) && !SLUG_RE.test(String(p.source_ref))) {
      pushError(errors, 'source_ref', 'format', 'source_ref must be a lowercase slug');
    }
    if (!U.isBlank(p.branch_ref) && !REF_RE.test(String(p.branch_ref))) {
      pushError(errors, 'branch_ref', 'format', 'branch_ref must be a branch code (letters, digits, . _ - :)');
    }

    // FK ids
    for (const field of ['source_id', 'collected_by', 'branch_id']) {
      const v = p[field];
      if (v !== null && v !== undefined && v !== '') {
        const n = Number(v);
        if (!Number.isInteger(n) || n <= 0) pushError(errors, field, 'integer', field + ' must be a positive integer or null');
      }
    }

    if (!U.isBlank(p.collected_at)) {
      const d = new Date(String(p.collected_at));
      if (Number.isNaN(d.getTime())) pushError(errors, 'collected_at', 'date', 'collected_at must be an ISO-8601 timestamp');
    }

    // enums — hard fail only in strict mode, otherwise warn
    for (const field of Object.keys(ENUMS)) {
      const v = p[field];
      if (U.isBlank(v)) continue;
      if (ENUMS[field].indexOf(String(v)) < 0) {
        if (strictEnums) pushError(errors, field, 'in', field + ' must be one of ' + ENUMS[field].join(', '));
        else warnings.push({ field: field, rule: 'in', message: field + ' value "' + v + '" is not in the documented list' });
      }
    }

    for (const field of Object.keys(DEFAULTS)) {
      if (U.isBlank(p[field])) {
        if (strictEnums) pushError(errors, field, 'required', field + ' is required (default ' + DEFAULTS[field] + ')');
        else warnings.push({ field: field, rule: 'default', message: field + ' missing; receiver default is ' + DEFAULTS[field] });
      }
    }

    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  // -------------------------------------------------------------------------
  //  request
  // -------------------------------------------------------------------------
  function requestHeaders(input) {
    const opts = input || {};
    const token = U.str(opts.token);
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-EG-Reference': U.str(opts.reference),
      'X-EG-Source': U.str(opts.source) || 'endow-whatsapp',
      'Idempotency-Key': U.str(opts.idempotencyKey)
    };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (opts.extra && typeof opts.extra === 'object') {
      for (const k of Object.keys(opts.extra)) headers[k] = String(opts.extra[k]);
    }
    return headers;
  }

  // -------------------------------------------------------------------------
  //  response classification
  // -------------------------------------------------------------------------
  function parseBody(raw) {
    if (raw === null || raw === undefined) return {};
    if (typeof raw === 'object') return raw;
    const s = String(raw).trim();
    if (!s) return {};
    try { return JSON.parse(s); } catch (e) { return { message: s.slice(0, 500) }; }
  }

  function pickLeadId(body) {
    const b = body || {};
    const candidates = [
      b.id,
      b.lead_id,
      b.reference,
      b.data && b.data.id,
      b.data && b.data.lead_id,
      b.data && b.data.reference,
      b.data && b.data.lead && b.data.lead.id,
      b.lead && b.lead.id
    ];
    for (const c of candidates) {
      if (c !== null && c !== undefined && String(c).trim() !== '') return String(c);
    }
    return '';
  }

  function duplicateSignal(body) {
    const b = body || {};
    const status = U.normalizeText(b.status || (b.data && b.data.status) || '');
    return b.duplicate === true ||
      (b.data && b.data.duplicate === true) ||
      status === 'duplicate' ||
      status === 'already_exists' ||
      status === 'exists';
  }

  function classifyResponse(input) {
    const inp = input || {};
    const status = Number(inp.status || (inp.statusCode || 0));
    const body = parseBody(inp.body);
    const headers = inp.headers || {};
    const retryAfterRaw = headers['retry-after'] || headers['Retry-After'] || body.retry_after;
    let retryAfterMs = 0;
    if (retryAfterRaw !== undefined && retryAfterRaw !== null && String(retryAfterRaw).trim() !== '') {
      const secs = Number(String(retryAfterRaw).trim());
      if (Number.isFinite(secs) && secs >= 0) retryAfterMs = Math.min(secs, 3600) * 1000;
      else {
        const when = new Date(String(retryAfterRaw));
        if (!Number.isNaN(when.getTime())) retryAfterMs = Math.max(0, when.getTime() - Date.now());
      }
    }

    const message = U.str(body.message || (body.error && (body.error.message || body.error)) || '');
    const base = {
      httpStatus: status,
      message: message,
      leadId: pickLeadId(body),
      reference: U.str(body.reference || (body.data && body.data.reference) || ''),
      updated: body.updated === true,
      fieldErrors: body.errors && typeof body.errors === 'object' ? body.errors : null,
      retryAfterMs: retryAfterMs,
      body: body
    };

    if (status === 0) {
      return Object.assign(base, { outcome: 'network_error', retryable: true, message: message || 'no response from lead endpoint' });
    }
    if (status >= 200 && status < 300) {
      if (duplicateSignal(body)) return Object.assign(base, { outcome: 'duplicate', retryable: false, message: message || 'lead already exists' });
      return Object.assign(base, { outcome: 'created', retryable: false, message: message || 'lead created' });
    }
    if (status === 409) {
      const outcome = duplicateSignal(body) ? 'duplicate' : 'conflict';
      return Object.assign(base, { outcome: outcome, retryable: false, message: message || (outcome === 'duplicate' ? 'lead already exists' : 'reference conflict') });
    }
    if (status === 422) {
      return Object.assign(base, { outcome: 'validation_error', retryable: false, message: message || 'validation failed' });
    }
    if (status === 401 || status === 403) {
      return Object.assign(base, { outcome: 'auth_error', retryable: false, message: message || 'authentication rejected' });
    }
    if (status === 404) {
      return Object.assign(base, { outcome: 'endpoint_missing', retryable: false, message: message || 'lead endpoint not found' });
    }
    if (status === 429) {
      return Object.assign(base, { outcome: 'rate_limited', retryable: true, message: message || 'rate limited' });
    }
    if (status === 408 || status === 425) {
      return Object.assign(base, { outcome: 'timeout', retryable: true, message: message || 'request timed out' });
    }
    if (status >= 500) {
      return Object.assign(base, { outcome: 'server_error', retryable: true, message: message || 'lead endpoint error' });
    }
    if (status >= 400) {
      return Object.assign(base, { outcome: 'client_error', retryable: false, message: message || 'request rejected' });
    }
    return Object.assign(base, { outcome: 'unknown', retryable: false, message: message || 'unexpected status ' + status });
  }

  // -------------------------------------------------------------------------
  //  retry
  // -------------------------------------------------------------------------
  function nextRetryMs(attempt, opts) {
    const options = opts || {};
    const maxAttempts = options.maxAttempts === undefined ? RETRY.maxAttempts : Number(options.maxAttempts);
    const n = Math.max(1, Number(attempt) || 1);
    if (n >= maxAttempts) return 0;
    const base = options.baseMs === undefined ? RETRY.baseMs : Number(options.baseMs);
    const factor = options.factor === undefined ? RETRY.factor : Number(options.factor);
    const cap = options.capMs === undefined ? RETRY.capMs : Number(options.capMs);
    // Keep the wait short enough that n8n does not offload the execution.
    if (options.retryAfterMs && options.retryAfterMs > 0) return Math.min(options.retryAfterMs, cap);
    const jitterRatio = options.jitterRatio === undefined ? RETRY.jitterRatio : Number(options.jitterRatio);
    const raw = Math.min(cap, base * Math.pow(factor, n - 1));
    const unit = options.seed === undefined ? Math.random() : seededUnit(options.seed + ':' + n);
    return Math.round(raw * (1 + jitterRatio * unit));
  }

  function shouldRetry(result, attempt, opts) {
    const options = opts || {};
    const maxAttempts = options.maxAttempts === undefined ? RETRY.maxAttempts : Number(options.maxAttempts);
    return !!(result && result.retryable) && Number(attempt || 0) < maxAttempts;
  }

  // -------------------------------------------------------------------------
  //  sync bookkeeping (eg_lead_sync)
  // -------------------------------------------------------------------------
  function syncId(reference) {
    return 'ls-' + U.hash('sync:' + U.str(reference)) + U.hash('row:' + U.str(reference));
  }

  function syncStatus(outcome) {
    switch (outcome) {
      case 'created': return 'sent';
      case 'duplicate': return 'duplicate';
      case 'validation_error': return 'invalid';
      case 'auth_error': return 'auth_failed';
      case 'rate_limited':
      case 'server_error':
      case 'network_error':
      case 'timeout':
      case 'conflict':
      case 'endpoint_missing':
      case 'client_error':
      case 'unknown': return 'failed';
      case 'skipped': return 'skipped';
      default: return 'pending';
    }
  }

  function buildSyncRow(input) {
    const inp = input || {};
    const nowMs = inp.nowMs === undefined ? Date.now() : Number(inp.nowMs);
    const reference = U.str(inp.reference);
    return {
      sync_id: inp.syncId || syncId(reference),
      student_id: U.str(inp.studentId),
      conversation_id: U.str(inp.conversationId),
      reference: reference,
      idempotency_key: U.str(inp.idempotencyKey),
      payload_json: typeof inp.payload === 'string' ? inp.payload : JSON.stringify(inp.payload || {}),
      status: U.str(inp.status) || 'pending',
      attempt: Number(inp.attempt || 0),
      http_status: Number(inp.httpStatus || 0),
      remote_lead_id: U.str(inp.remoteLeadId),
      error: U.str(inp.error).slice(0, 1000),
      next_retry_ms: Number(inp.nextRetryMs || 0),
      created_at: U.str(inp.createdAt) || new Date(nowMs).toISOString(),
      updated_at: new Date(nowMs).toISOString(),
      last_attempt_at: U.str(inp.lastAttemptAt)
    };
  }

  // -------------------------------------------------------------------------
  //  gating
  // -------------------------------------------------------------------------
  // Forward only when the intake is complete ("final") by default, so a
  // half-filled profile never reaches the CRM. Override with EG_LEAD_SYNC_ON.
  function shouldForward(input) {
    const inp = input || {};
    const enabled = inp.enabled === undefined ? true : inp.enabled === true;
    if (!enabled) return { ok: false, reason: 'disabled' };
    const actions = U.asArray(inp.actions, ['final']).map((a) => U.normalizeText(a)).filter(Boolean);
    const action = U.normalizeText(inp.action);
    if (actions.indexOf(action) < 0) return { ok: false, reason: 'action_' + (action || 'none') };
    // An age-gated rejection is not a lead. This guard is the last line of
    // defence if a caller forgets to branch before reaching lead sync.
    const reasons = U.asArray(inp.eligibility && inp.eligibility.reasons, []);
    if (reasons.indexOf('age_above') > -1) return { ok: false, reason: 'age_above' };
    const student = inp.student || {};
    const hasName = !U.isBlank(student.full_name || student.preferred_name);
    const waId = U.str(student.wa_chat_id || student.student_id);
    const isLid = /@lid\s*$/i.test(waId);
    const hasPhone = !U.isBlank(student.phone) || (!isLid && !U.isBlank(student.wa_chat_id));
    if (!hasName) return { ok: false, reason: 'missing_full_name' };
    if (!hasPhone) return { ok: false, reason: 'missing_phone' };
    return { ok: true, reason: 'ok' };
  }

  // -------------------------------------------------------------------------
  //  one-shot orchestration helper used by the n8n Code nodes
  // -------------------------------------------------------------------------
  function prepare(input) {
    const inp = input || {};
    const opts = inp.options || {};
    const payload = buildLeadPayload(inp);
    const validation = validatePayload(payload, { defaultCountry: opts.defaultCountry, strictEnums: opts.strictEnums, nowMs: opts.nowMs });
    const key = idempotencyKey(payload);
    const maxAttempts = opts.maxAttempts === undefined ? RETRY.maxAttempts : Number(opts.maxAttempts);
    return {
      payload: payload,
      validation: validation,
      idempotencyKey: key,
      headers: requestHeaders({
        token: opts.token,
        reference: payload.reference,
        source: opts.source,
        idempotencyKey: key
      }),
      maxAttempts: maxAttempts,
      row: buildSyncRow({
        studentId: (inp.student && inp.student.student_id) || '',
        conversationId: (inp.conversation && (inp.conversation.conversation_id || inp.conversation.chatId)) || '',
        reference: payload.reference,
        idempotencyKey: key,
        payload: payload,
        status: validation.ok ? 'pending' : 'invalid',
        attempt: 0,
        error: validation.ok ? '' : validation.errors.map((e) => e.field + ':' + e.rule).join(', '),
        nowMs: opts.nowMs
      })
    };
  }

  EG.leadforward = {
    LIMITS, ENUMS, DEFAULTS, RETRY, PROGRAM_LABELS,
    normalizePhone, referenceFor, idempotencyKey, contentHash, isSameEnquiry,
    buildLeadPayload, buildNotes, buildHandoffBrief, validatePayload, requestHeaders,
    classifyResponse, nextRetryMs, shouldRetry,
    syncId, syncStatus, buildSyncRow, shouldForward, prepare
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.leadforward;
})(typeof globalThis !== 'undefined' ? globalThis : this);

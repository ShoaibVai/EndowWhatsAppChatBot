// ============================================================================
//  Conversation state machine. The orchestrator asks this module what to do;
//  it never hardcodes the next question in a node.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const STATES = ['new', 'collecting', 'confirming', 'evaluating', 'advising', 'assigned', 'human', 'paused', 'closed', 'lock'];
  const FINAL_STATES = ['closed'];

  const COLUMNS = [
    'conversation_id', 'student_id', 'state', 'current_step', 'pending_fields', 'asked_fields',
    'last_question_keys', 'last_question_at_ms', 'last_inbound_message_id', 'last_outbound_hash',
    'recent_outbound_hashes', 'recent_template_ids', 'last_affirmations', 'language', 'intent', 'consecutive_unanswered',
    'nudge_count', 'assignment_lease_owner', 'assignment_lease_expires_ms', 'processing_owner',
    'processing_expires_ms', 'version', 'flags_json',
    'last_activity_ms', 'ai_paused', 'pause_reason', 'paused_until_ms', 'last_error',
    'outbound_pending_json', 'last_retention_ms', 'created_at', 'updated_at'
  ];

  function defaultConversation(chatId, now) {
    const t = now === undefined ? Date.now() : now;
    return {
      conversation_id: U.str(chatId),
      student_id: U.str(chatId),
      state: 'new',
      current_step: '',
      pending_fields: [],
      asked_fields: {},
      last_question_keys: [],
      last_question_at_ms: 0,
      last_inbound_message_id: '',
      last_outbound_hash: '',
      recent_outbound_hashes: [],
      recent_template_ids: [],
      last_affirmations: [],
      language: '',
      intent: '',
      consecutive_unanswered: 0,
      nudge_count: 0,
      assignment_lease_owner: '',
      assignment_lease_expires_ms: 0,
      processing_owner: '',
      processing_expires_ms: 0,
      version: 0,
      flags_json: {},
      last_activity_ms: t,
      ai_paused: false,
      pause_reason: '',
      paused_until_ms: 0,
      last_error: '',
      outbound_pending_json: '',
      last_retention_ms: 0,
      created_at: U.iso(t),
      updated_at: U.iso(t)
    };
  }

  function deserializeConversation(row) {
    const out = defaultConversation(row && row.conversation_id, Date.now());
    if (!row) return out;
    for (const k of COLUMNS) {
      if (row[k] !== undefined && row[k] !== null && row[k] !== '') out[k] = row[k];
    }
    out.pending_fields = U.asArray(row.pending_fields, []);
    out.asked_fields = U.parseJsonObject(row.asked_fields, {});
    out.last_question_keys = U.asArray(row.last_question_keys, []);
    out.recent_outbound_hashes = U.asArray(row.recent_outbound_hashes, []);
    out.recent_template_ids = U.asArray(row.recent_template_ids, []);
    out.last_affirmations = U.asArray(row.last_affirmations, []);
    out.flags_json = U.parseJsonObject(row.flags_json, {});
    out.ai_paused = row.ai_paused === true;
    for (const k of ['last_question_at_ms', 'consecutive_unanswered', 'nudge_count', 'assignment_lease_expires_ms', 'processing_expires_ms', 'version', 'last_activity_ms', 'paused_until_ms', 'last_retention_ms']) {
      out[k] = U.num(out[k], 0);
    }
    return out;
  }

  function serializeConversation(conv) {
    const c = Object.assign({}, conv);
    const out = {};
    for (const k of COLUMNS) out[k] = c[k];
    out.conversation_id = U.str(c.conversation_id);
    out.student_id = U.str(c.student_id || c.conversation_id);
    out.pending_fields = JSON.stringify(U.asArray(c.pending_fields, []));
    out.asked_fields = JSON.stringify(U.parseJsonObject(c.asked_fields, {}));
    out.last_question_keys = JSON.stringify(U.asArray(c.last_question_keys, []));
    out.recent_outbound_hashes = JSON.stringify(U.asArray(c.recent_outbound_hashes, []));
    out.recent_template_ids = JSON.stringify(U.asArray(c.recent_template_ids, []));
    out.last_affirmations = JSON.stringify(U.asArray(c.last_affirmations, []));
    out.flags_json = JSON.stringify(U.parseJsonObject(c.flags_json, {}));
    out.ai_paused = c.ai_paused === true;
    for (const k of ['last_question_at_ms', 'consecutive_unanswered', 'nudge_count', 'assignment_lease_expires_ms', 'processing_expires_ms', 'version', 'last_activity_ms', 'paused_until_ms', 'last_retention_ms']) {
      out[k] = U.num(c[k], 0);
    }
    out.updated_at = U.iso();
    out.created_at = c.created_at || U.iso();
    for (const k of COLUMNS) if (out[k] === undefined) out[k] = (k === 'ai_paused' ? false : '');
    return out;
  }

  function isPaused(conv, now) {
    if (!conv || conv.ai_paused !== true) return false;
    const until = U.num(conv.paused_until_ms, 0);
    return !until || until > (now === undefined ? Date.now() : now);
  }

  function pause(conv, reason, now, hours) {
    const at = now === undefined ? Date.now() : now;
    const out = Object.assign({}, conv);
    out.ai_paused = true;
    out.pause_reason = U.str(reason) || 'human';
    out.paused_until_ms = at + U.num(hours, 24) * 60 * 60 * 1000;
    out.updated_at = U.iso(at);
    return out;
  }

  function resume(conv, now) {
    const out = Object.assign({}, conv);
    out.ai_paused = false;
    out.pause_reason = '';
    out.paused_until_ms = 0;
    if (out.state === 'human' || out.state === 'paused') out.state = 'collecting';
    out.updated_at = U.iso(now === undefined ? Date.now() : now);
    return out;
  }

  function recordAsked(conv, fields, now) {
    const at = now === undefined ? Date.now() : now;
    const out = Object.assign({}, conv);
    const asked = Object.assign({}, out.asked_fields || {});
    for (const f of fields || []) {
      const rec = asked[f] || { count: 0, last_ms: 0 };
      asked[f] = { count: U.int(rec.count, 0) + 1, last_ms: at };
    }
    out.asked_fields = asked;
    out.last_question_keys = (fields || []).slice();
    out.last_question_at_ms = at;
    out.pending_fields = (fields || []).slice();
    out.last_activity_ms = at;
    return out;
  }

  function recordOutbound(conv, text, templateId, now, keep) {
    const at = now === undefined ? Date.now() : now;
    const out = Object.assign({}, conv);
    const h = U.hash(U.normalizeText(text || ''));
    const recent = U.asArray(out.recent_outbound_hashes, []).filter((x) => x !== h);
    recent.unshift(h);
    out.recent_outbound_hashes = recent.slice(0, keep === undefined ? 6 : keep);
    out.last_outbound_hash = h;
    const tids = U.asArray(out.recent_template_ids, []).filter((x) => x !== templateId);
    if (templateId) tids.unshift(templateId);
    out.recent_template_ids = tids.slice(0, 6);
    out.last_activity_ms = at;
    out.updated_at = U.iso(at);
    return out;
  }

  function touch(conv, now) {
    const out = Object.assign({}, conv);
    out.version = U.int(out.version, 0) + 1;
    out.updated_at = U.iso(now === undefined ? Date.now() : now);
    return out;
  }

  function chooseIntent(decisions, extraction) {
    const d = decisions || {};
    const e = extraction || {};
    const threshold = 0.55;
    if (d.source === 'jev' && d.ok && U.num(d.confidence, 0) >= threshold && d.intent && d.intent !== 'unknown') return d.intent;
    if (e.intent && e.intent !== 'unknown') return e.intent;
    return d.intent || 'unknown';
  }

  function decide(input) {
    const student = input.student || {};
    const conv = input.conversation || {};
    const decisions = input.decisions || {};
    const extraction = input.extraction || {};
    const cfg = input.config || {};
    const now = input.nowMs === undefined ? Date.now() : input.nowMs;
    const maxQ = U.int(cfg.maxQuestions, 2);

    if (isPaused(conv, now)) return { action: 'silent', reason: 'paused' };
    if (FINAL_STATES.indexOf(conv.state) > -1) return { action: 'closed', reason: 'closed' };

    const intent = chooseIntent(decisions, extraction);
    const wantsHuman = decisions.wantsHuman === true || extraction.asksForHuman === true || intent === 'wants_human';
    const isSpam = decisions.isSpam === true || extraction.isSpam === true || intent === 'spam';
    if (isSpam) return { action: 'blocked', reason: 'spam', intent: intent };
    if (wantsHuman) return { action: 'human', reason: 'user_requested', intent: intent };
    if (input.media === true) return { action: 'media', reason: 'media_without_text', intent: intent };

    if (!student.target_program) {
      return { action: 'ask', fields: ['target_program'], reason: 'program_unknown', intent: intent };
    }

    const confirmed = conv.flags_json && conv.flags_json.profile_confirmed === true;
    const ready = EG.profile.isReadyForEvaluation(student, student.target_program);
    const missing = EG.profile.missingFields(student, student.target_program);
    const next = EG.profile.nextQuestions(student, student.target_program, conv.asked_fields, maxQ, now);

    if (conv.state === 'confirming' && (intent === 'confirm' || extraction.confirms === true)) {
      return { action: 'evaluate', reason: 'profile_confirmed', intent: intent };
    }
    if (conv.state === 'confirming' && (intent === 'reject' || extraction.rejects === true)) {
      return { action: 'ask', fields: next.fields.length ? next.fields : missing.slice(0, maxQ), reason: 'correction_requested', intent: intent };
    }

    if (conv.state === 'assigned' || conv.state === 'advising') {
      if (intent === 'ask_question' || intent === 'greeting' || intent === 'documents') {
        return { action: 'answer', reason: 'assigned_question', intent: intent, fields: [] };
      }
      if (intent === 'provide_info' && input.profileChanged === true) {
        return { action: 'answer', reason: 'assigned_new_info', intent: intent, fields: [] };
      }
      return { action: 'answer', reason: 'assigned_default', intent: intent, fields: [] };
    }

    if (ready) {
      if (!confirmed) return { action: 'confirm', reason: 'ready_to_confirm', intent: intent, fields: [] };
      return { action: 'evaluate', reason: 'ready', intent: intent, fields: [] };
    }

    if (next.escalate) return { action: 'human', reason: 'too_many_unanswered', intent: intent };

    return { action: 'ask', fields: next.fields.length ? next.fields : missing.slice(0, maxQ), reason: 'missing_profile', intent: intent };
  }

  function applyDecision(conv, decision, now) {
    const at = now === undefined ? Date.now() : now;
    const out = Object.assign({}, conv);
    out.last_activity_ms = at;
    out.intent = U.str(decision.intent || out.intent);
    if (decision.action === 'ask') {
      out.state = out.state === 'new' ? 'collecting' : out.state;
      out.current_step = 'ask';
      return recordAsked(out, decision.fields || [], at);
    }
    if (decision.action === 'confirm') {
      out.state = 'confirming';
      out.current_step = 'confirm';
      out.pending_fields = [];
      return out;
    }
    if (decision.action === 'evaluate') {
      out.state = 'evaluating';
      out.current_step = 'evaluate';
      out.pending_fields = [];
      return out;
    }
    if (decision.action === 'human') {
      out.state = 'human';
      out.current_step = 'human';
      out.ai_paused = true;
      out.pause_reason = decision.reason || 'user_requested';
      out.paused_until_ms = at + 24 * 60 * 60 * 1000;
      out.pending_fields = [];
      return out;
    }
    if (decision.action === 'media') {
      out.current_step = 'media';
      return out;
    }
    if (decision.action === 'blocked' || decision.action === 'silent' || decision.action === 'closed') {
      return out;
    }
    if (decision.action === 'answer') {
      out.current_step = 'answer';
      return out;
    }
    return out;
  }

  function shouldFollowUp(conv, now, cfg) {
    const at = now === undefined ? Date.now() : now;
    if (!conv || isPaused(conv, at)) return false;
    if (conv.flags_json && conv.flags_json.opted_out === true) return false;
    if (['collecting', 'confirming', 'advising', 'new'].indexOf(conv.state) < 0) return false;
    const hours = U.num(cfg && cfg.followupHours, 24);
    const max = U.int(cfg && cfg.followupMax, 3);
    if (U.int(conv.nudge_count, 0) >= max) return false;
    return U.num(conv.last_activity_ms, 0) > 0 && at - U.num(conv.last_activity_ms, 0) > hours * 60 * 60 * 1000;
  }

  function shouldClose(conv, now, cfg) {
    const at = now === undefined ? Date.now() : now;
    if (!conv || isPaused(conv, at)) return false;
    if (['collecting', 'confirming', 'advising', 'new'].indexOf(conv.state) < 0) return false;
    const hours = U.num(cfg && cfg.idleCloseHours, 72);
    return U.num(conv.last_activity_ms, 0) > 0 && at - U.num(conv.last_activity_ms, 0) > hours * 60 * 60 * 1000;
  }

  EG.state = {
    STATES, FINAL_STATES, COLUMNS, defaultConversation, deserializeConversation,
    serializeConversation, isPaused, pause, resume, recordAsked, recordOutbound,
    touch, chooseIntent, decide, applyDecision, shouldFollowUp, shouldClose
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.state;
})(typeof globalThis !== 'undefined' ? globalThis : this);

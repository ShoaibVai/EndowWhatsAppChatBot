// ============================================================================
//  Counselor notification — deterministic, staff-facing.
//
//  Pure: builds the WhatsApp chat id from the counselor row and a short brief
//  from values already verified by the student. It never invents a fact and
//  never promises admission. Delivery and logging live in EG · 13.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  // Accepts 01XXXXXXXXX, 8801XXXXXXXXX, +880…, 00…, or a full WAHA id.
  function chatIdFor(counselor) {
    const c = counselor || {};
    const raw = U.str(c.wa_number || c.phone).trim();
    if (!raw) return '';
    if (/@(c\.us|s\.whatsapp\.net)$/i.test(raw)) return raw;
    let digits = U.digits(raw);
    if (!digits) return '';
    if (digits.indexOf('00') === 0) digits = digits.slice(2);
    if (digits.length === 11 && digits.charAt(0) === '0') digits = '880' + digits.slice(1);
    else if (digits.length === 10 && digits.charAt(0) === '1') digits = '880' + digits;
    if (digits.length < 8 || digits.length > 15) return '';
    return digits + '@c.us';
  }

  function messageId(assignment) {
    const id = U.str(assignment && (assignment.assignment_id || assignment.id));
    return id ? 'counselor-notify-' + id : '';
  }

  // A WhatsApp @lid hidden id is NOT a phone number. Never present one as a
  // phone line; callers fall back to "not provided".
  function cleanPhone(v) {
    const s = U.str(v);
    if (!s || /@lid/i.test(s)) return '';
    return s.replace(/@.*$/, '');
  }

  function updateMessageId(input) {
    const p = input || {};
    const seed = U.str(p.conversation_id || p.student_id || p.chat_id) || 'unknown';
    const stamp = U.num(p.now, Date.now());
    return 'counselor-update-' + seed + '-' + stamp;
  }

  function brief(input) {
    const p = input || {};
    const s = p.student || {};
    const a = p.assignment || {};
    const c = p.counselor || {};
    const conv = p.conversation || {};
    const lines = ['New WhatsApp lead assigned to you.'];
    lines.push('Name: ' + (U.str(s.full_name || s.preferred_name) || 'not provided'));
    const program = [U.str(s.target_program || a.program), U.str(s.programme_field), U.str(s.target_intake) ? 'intake ' + U.str(s.target_intake) : ''].filter(Boolean).join(' · ');
    if (program) lines.push('Programme: ' + program);
    const phone = cleanPhone(s.phone) || cleanPhone(s.wa_chat_id);
    lines.push('Phone: ' + (phone || 'not provided'));
    const edu = [];
    if (U.str(s.highest_education || s.last_education)) edu.push(U.str(s.highest_education || s.last_education));
    if (s.gpa !== null && s.gpa !== undefined && s.gpa !== '') edu.push('GPA ' + s.gpa + (s.gpa_scale ? '/' + s.gpa_scale : ''));
    if (U.str(s.english_test)) edu.push(U.str(s.english_test) + (U.str(s.english_score) ? ' ' + s.english_score : ''));
    if (edu.length) lines.push('Education: ' + edu.join(' · '));
    if (U.str(s.eligibility_status)) lines.push('Preliminary eligibility: ' + U.str(s.eligibility_status));
    if (U.str(conv.conversation_id || s.wa_chat_id)) lines.push('Chat: ' + U.str(conv.conversation_id || s.wa_chat_id));
    if (U.str(a.assignment_id)) lines.push('Assignment: ' + U.str(a.assignment_id));
    if (U.str(c.name)) lines.push('Counselor: ' + U.str(c.name));
    lines.push('Open the chat and reply to the student.');
    return lines.join('\n').slice(0, 1200);
  }

  function shouldSend(input) {
    const p = input || {};
    if (p.enabled === false) return { ok: false, reason: 'disabled' };
    const a = p.assignment || {};
    if (!U.str(a.assignment_id)) return { ok: false, reason: 'no_assignment' };
    if (U.str(a.status) && U.str(a.status) !== 'assigned') return { ok: false, reason: 'not_assigned' };
    const chatId = chatIdFor(p.counselor);
    if (!chatId) return { ok: false, reason: 'no_counselor_number' };
    return { ok: true, reason: 'ok', chatId: chatId };
  }

  // counselor_update: the student sent name/phone (or a language-switch
  // request) while the conversation is AI-paused for a counselor. There may
  // be no usable assignment row on this path, so only enablement and a
  // reachable counselor number are required. The caller must resolve the
  // counselor row (counselor_id) - the assignment id alone is not enough to
  // find the counselor's WhatsApp number.
  function updateBrief(input) {
    const p = input || {};
    const s = p.student || {};
    const a = p.assignment || {};
    const c = p.counselor || {};
    const conv = p.conversation || {};
    const upd = p.update || {};
    const name = U.str(upd.full_name || upd.name || s.full_name || s.preferred_name) || 'not provided';
    const phone = cleanPhone(upd.phone || s.phone) || cleanPhone(s.wa_chat_id) || 'not provided';
    const lines = ['Student update (AI paused):'];
    lines.push('Name: ' + name);
    lines.push('Phone: ' + phone);
    const lang = U.str(upd.language || upd.language_change || upd.preferred_language);
    if (lang) lines.push('Language: ' + lang);
    const skip = { full_name: 1, name: 1, phone: 1, language: 1, language_change: 1, preferred_language: 1 };
    for (const k of Object.keys(upd)) {
      if (skip[k]) continue;
      const v = upd[k];
      if (v === null || v === undefined || v === '') continue;
      lines.push('Update ' + k + ': ' + (typeof v === 'object' ? JSON.stringify(v) : String(v)));
    }
    if (U.str(conv.conversation_id || s.wa_chat_id)) lines.push('Chat: ' + U.str(conv.conversation_id || s.wa_chat_id));
    if (U.str(a.assignment_id)) lines.push('Assignment: ' + U.str(a.assignment_id));
    if (U.str(c.name)) lines.push('Counselor: ' + U.str(c.name));
    lines.push('The student wrote while AI was paused. Please reply in the chat.');
    return lines.join('\n').slice(0, 1200);
  }

  function shouldSendUpdate(input) {
    const p = input || {};
    if (p.enabled === false) return { ok: false, reason: 'disabled' };
    const chatId = chatIdFor(p.counselor);
    if (!chatId) return { ok: false, reason: 'no_counselor_number' };
    return { ok: true, reason: 'ok', chatId: chatId };
  }

  function contactLine(student, phone) {
    const p = cleanPhone(phone) || cleanPhone(student && (student.phone || student.wa_chat_id));
    return p || 'not provided';
  }

  function questionLine(question) {
    const q = U.str(question).replace(/\s+/g, ' ').trim();
    return q ? q.slice(0, 600) : 'not captured';
  }

  function complexMessageId(input) {
    const p = input || {};
    const id = U.str(p.assignment_id || p.conversation_id);
    return id ? 'complex-handoff-' + id : '';
  }

  function wrongChannelMessageId(input) {
    const p = input || {};
    const seed = U.str(p.conversation_id || p.student_id) || 'unknown';
    return 'wrong-channel-' + seed + '-' + U.hash(U.normalizeText(U.str(p.question) || ''));
  }

  // Sent to the named complex-question counselor after the lead is handed over.
  function complexBrief(input) {
    const p = input || {};
    const s = p.student || {};
    const a = p.assignment || {};
    const c = p.counselor || {};
    const conv = p.conversation || {};
    const lines = ['New question handed over to you.'];
    lines.push('Name: ' + (U.str(s.full_name || s.preferred_name) || 'not provided'));
    lines.push('Phone: ' + contactLine(s, p.phone));
    const program = [U.str(s.target_program || a.program), U.str(s.programme_field), U.str(s.target_intake) ? 'intake ' + U.str(s.target_intake) : ''].filter(Boolean).join(' · ');
    if (program) lines.push('Programme: ' + program);
    lines.push('Question: ' + questionLine(p.question));
    if (U.str(conv.conversation_id || s.wa_chat_id)) lines.push('Chat: ' + U.str(conv.conversation_id || s.wa_chat_id));
    if (U.str(a.assignment_id)) lines.push('Assignment: ' + U.str(a.assignment_id));
    if (U.str(c.name)) lines.push('Counselor: ' + U.str(c.name));
    lines.push('This lead is now assigned to you. Please contact them.');
    return lines.join('\n').slice(0, 1200);
  }

  // Sent to the lead's existing counselor when the student writes to the bot
  // channel instead of their counselor's channel.
  function wrongChannelBrief(input) {
    const p = input || {};
    const s = p.student || {};
    const a = p.assignment || {};
    const c = p.counselor || {};
    const conv = p.conversation || {};
    const lines = ['Wrong WhatsApp channel'];
    lines.push('Your assigned student wrote to the bot channel instead of your chat.');
    lines.push('Name: ' + (U.str(s.full_name || s.preferred_name) || 'not provided'));
    lines.push('Phone: ' + contactLine(s, p.phone));
    lines.push('Question: ' + questionLine(p.question));
    if (U.str(conv.conversation_id || s.wa_chat_id)) lines.push('Chat: ' + U.str(conv.conversation_id || s.wa_chat_id));
    if (U.str(a.assignment_id)) lines.push('Assignment: ' + U.str(a.assignment_id));
    if (U.str(c.name)) lines.push('Counselor: ' + U.str(c.name));
    lines.push('Please follow up with the student directly. The bot will not reply.');
    return lines.join('\n').slice(0, 1200);
  }

  EG.notify = {
    chatIdFor, messageId, brief, shouldSend, updateBrief, shouldSendUpdate, updateMessageId,
    complexMessageId, wrongChannelMessageId, complexBrief, wrongChannelBrief, cleanPhone
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.notify;
})(typeof globalThis !== 'undefined' ? globalThis : this);

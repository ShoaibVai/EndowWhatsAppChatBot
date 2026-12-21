const init = $('Init').first().json;
const stuRow = $('Get Student').first().json || {};
const convRow = $('Get Conversation').first().json || {};
const text = String(init.text || '');
const conv = { pause_reason: convRow.pause_reason || '', state: convRow.state || '' };

// An age-declined lead, a completed handoff, a wrong-channel report, an
// opt-out and an admin close are all terminal: stay completely silent,
// including language-switch requests, and never notify a counselor from here.
if (conv.state === 'closed' || conv.pause_reason === 'not_eligible' || conv.pause_reason === 'nusrat_handoff' || conv.pause_reason === 'wrong_channel' || conv.pause_reason === 'opted_out' || conv.pause_reason === 'admin_closed') {
  return [{ json: { action: 'silent', conv: conv } }];
}

// Deterministic extraction only: the LLM is never called while paused.
const parsed = EG.leadstate.parseText(text) || { candidates: [] };
const cands = parsed.candidates || [];
const pickVal = function (f) { const c = cands.find(function (x) { return x.field === f; }); return c ? c.value : ''; };
const student = Object.assign({}, stuRow);
const update = {};

const name = pickVal('name');
if (name && name !== student.full_name) update.full_name = name;
const phone = pickVal('phone');
if (phone && phone !== student.phone) update.phone = phone;

// A language-switch request must still be answered while paused, even
// though the AI itself stays quiet.
const low = text.toLowerCase();
const asksLang = /\b(speak|talk|reply|answer|write|message|switch|change|prefer|bolun|bolo|kotha|likhun|likhen|chai)\b/.test(low) || /বলুন|বলো|কথা|উত্তর|লিখুন|লিখেন|চাই/.test(text);
let lang = '';
if (asksLang) {
  if (/\bbanglish\b/.test(low)) lang = 'banglish';
  else if (/\benglish\b|ইংরেজি|ইংলিশ|ingreji/.test(low)) lang = 'en';
  else if (/\bbangla\b|\bbengali\b|বাংলা|বাংলায়/.test(low)) lang = 'bn';
}
if (lang) update.language = lang;

const changed = Object.keys(update).length > 0;
if (!changed) return [{ json: { action: 'silent', conv: conv } }];

if (update.full_name) student.full_name = update.full_name;
if (update.phone) student.phone = update.phone;

const replies = {
  en: 'Noted. A counselor is handling this chat and will reply in English.',
  bn: 'ঠিক আছে। একজন কাউন্সেলর এই চ্যাটে বাংলায় উত্তর দেবেন।',
  banglish: 'Thik ache. Ekjon counselor ei chat-e Banglish-e uttor deben.'
};
const payload = lang ? {
  chatId: init.chatId,
  conversation_id: convRow.conversation_id || init.chatId || '',
  inbound_message_id: init.waId || '',
  language: lang,
  category: 'answer',
  template_id: 'engine_paused_lang',
  student: student,
  program: {},
  questions: [],
  facts: {},
  reply_text: replies[lang],
  is_summary: false,
  is_first: false,
  packed: false,
  lead_state: { fields: {} },
  recent_template_ids: null
} : null;

const notifyBody = {
  kind: 'counselor_update',
  assignment_id: '',
  student_id: student.student_id || stuRow.student_id || '',
  counselor_id: student.assigned_counselor_id || stuRow.assigned_counselor_id || '',
  conversation_id: convRow.conversation_id || init.chatId || '',
  update: update
};

return [{ json: { action: 'notify', conv: conv, studentRow: student, notifyBody: notifyBody, payload: payload } }];
// ============================================================================
//  Incoming-call policy.
//
//  WhatsApp now lets people call the business number directly. The assistant
//  cannot take calls, so every incoming call is rejected immediately and the
//  caller gets one short bilingual message: do not call, write here instead,
//  and use the assigned counselor's number when one is assigned.
//
//  The text is bilingual on purpose: there is no message to detect a language
//  from, and both lines are short enough to stay one WhatsApp bubble.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  function isCallEvent(event) {
    const e = U.normalizeText(String(event || ''));
    return e === 'call.received' || e.indexOf('call.') === 0;
  }

  function parseCall(payload, fallbackTs) {
    const p = payload || {};
    const ts = Number(p.timestamp || fallbackTs || 0);
    return {
      callId: U.str(p.id),
      from: U.str(p.from),
      isVideo: p.isVideo === true,
      isGroup: p.isGroup === true,
      ts: Number.isFinite(ts) && ts > 0 ? (ts < 1e12 ? ts * 1000 : ts) : Date.now()
    };
  }

  // A number a caller can actually dial from WhatsApp: digits only with the
  // local 0-prefix is what the counselors publish.
  function dialable(number) {
    const raw = U.str(number).trim();
    if (!raw) return '';
    const digits = U.digits(raw);
    if (!digits) return '';
    if (digits.length === 13 && digits.indexOf('880') === 0) return '0' + digits.slice(3);
    if (digits.length === 12 && digits.indexOf('88') === 0) return '0' + digits.slice(2);
    return raw.indexOf('+') === 0 ? '+' + digits : digits;
  }

  function replyText(input) {
    const opts = input || {};
    const name = U.str(opts.counselorName).trim();
    const number = dialable(opts.counselorNumber);
    const lines = [
      'Calls to this number are not answered — please send a message here instead.',
      'এই নম্বরে কল নেওয়া হয় না — অনুগ্রহ করে এখানে মেসেজ করুন।'
    ];
    if (number) {
      const who = name ? name + ' — ' + number : number;
      lines.push('Your counselor: ' + who + '.');
      lines.push('আপনার কাউন্সেলর: ' + who + '।');
    } else {
      lines.push('Write here and the assigned counselor will contact you.');
      lines.push('এখানে মেসেজ করুন, কাউন্সেলর আপনার সাথে যোগাযোগ করবেন।');
    }
    return lines.join('\n');
  }

  EG.calls = { isCallEvent, parseCall, dialable, replyText };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.calls;
})(typeof globalThis !== 'undefined' ? globalThis : this);

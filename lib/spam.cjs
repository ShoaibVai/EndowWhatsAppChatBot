// ============================================================================
//  Anti-spam, anti-repetition and graduated throttling.
//  Pure functions so every threshold is testable without n8n.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const SPAM_TERMS = [
    'casino', 'betting', 'lottery', 'loan offer', 'instant loan', 'crypto', 'bitcoin',
    'investment plan', 'forex', 'seo service', 'digital marketing', 'buy followers',
    'work from home', 'earn money', 'job offer', 'commission', 'click here', 'limited offer',
    'telegram', 't.me/', 'wa.me/', 'whatsapp group', 'bulk message', 'viagra', 'adult',
    'guaranteed returns', 'buy crypto', 'double your money', 'forex signals'
  ];

  function textSignals(text) {
    const s = U.normalizeText(text);
    const reasons = [];
    let score = 0;
    if (/https?:\/\/|www\./i.test(s)) { score += 30; reasons.push('link'); }
    for (const term of SPAM_TERMS) {
      if (s.includes(term)) { score += 15; reasons.push('term:' + term); }
    }
    if (s.length > 1200) { score += 10; reasons.push('very_long'); }
    if ((s.match(/[!?]{3,}/g) || []).length) { score += 10; reasons.push('shouting'); }
    return { score: U.clamp(score, 0, 100), reasons: U.unique(reasons) };
  }

  function inbound(messages) {
    return (messages || []).filter((m) => m && U.str(m.direction) === 'in' && U.num(m.created_ms, 0) > 0);
  }

  function rateDecision(input) {
    const now = input.nowMs === undefined ? Date.now() : input.nowMs;
    const cfg = input.config || {};
    const chatPerMin = U.int(cfg.chatPerMin, 6);
    const chatPer10 = U.int(cfg.chatPer10Min, 25);
    const globalPerMin = U.int(cfg.globalPerMin, 60);
    const duplicateWindow = U.int(cfg.duplicateWindow, 5);
    const msgs = inbound(input.messages);
    const lastMin = msgs.filter((m) => U.num(m.created_ms, 0) >= now - 60 * 1000);
    const last10 = msgs.filter((m) => U.num(m.created_ms, 0) >= now - 10 * 60 * 1000);
    const globalCount = U.int(input.globalCount, 0);
    const currentHash = U.str(input.bodyHash) || U.hash(input.text || '');
    const recent = last10.slice().sort((a, b) => U.num(b.created_ms, 0) - U.num(a.created_ms, 0)).slice(0, duplicateWindow);
    const repeats = recent.filter((m) => U.str(m.body_hash) === currentHash).length;
    const signals = textSignals(input.text || '');
    const reasons = [];
    let action = 'allow';
    let score = signals.score;

    if (repeats >= 1) { score += 10; reasons.push('repeated_message'); }
    if (repeats >= 3) { score += 20; reasons.push('repeated_many'); }

    if (signals.score >= 60) {
      action = 'block';
      reasons.push('spam_content');
    } else if (repeats >= 3) {
      action = 'mute';
      reasons.push('repetition_mute');
    } else if (lastMin.length >= chatPerMin) {
      action = 'mute';
      reasons.push('chat_rate_minute');
    } else if (last10.length >= chatPer10) {
      action = 'mute';
      reasons.push('chat_rate_10min');
    } else if (globalCount >= globalPerMin) {
      action = 'throttle';
      reasons.push('global_rate');
    } else if (repeats >= 2) {
      action = 'warn';
      reasons.push('repetition_warn');
    }

    // A bare link is a normal thing to type ("here is my portfolio: https://…").
    // Warn on a link only when another signal backs it up (scam term, shouting,
    // very long body); the link itself still contributes to the block score.
    const linkOnly = signals.reasons.length === 1 && signals.reasons[0] === 'link';
    if (action === 'allow' && score >= 30 && !linkOnly) {
      action = 'warn';
      reasons.push('suspicious_content');
    }

    return {
      action: action,
      score: U.clamp(score, 0, 100),
      reasons: U.unique(reasons),
      counts: { last_min: lastMin.length, last_10min: last10.length, global: globalCount, repeats: repeats },
      mute_until_ms: action === 'mute' ? now + 15 * 60 * 1000 : 0,
      notify: ['warn', 'mute', 'throttle'].indexOf(action) > -1,
      category: action === 'block' ? 'spam_warning' : action === 'mute' ? 'rate_limited' : action === 'warn' ? 'spam_warning' : '',
      wait_ms: action === 'throttle' ? 20 * 1000 : 0
    };
  }

  function shouldWarn(lastWarningMs, nowMs, cooldownMin) {
    const last = U.num(lastWarningMs, 0);
    const now = nowMs === undefined ? Date.now() : nowMs;
    return !last || now - last > U.num(cooldownMin, 30) * 60 * 1000;
  }

  function outboundGuard(text, recentHashes) {
    const h = U.hash(U.normalizeText(text || ''));
    const list = U.asArray(recentHashes, []);
    return { ok: list.indexOf(h) < 0, hash: h, repeated: list.indexOf(h) > -1 };
  }

  function noteOutbound(recentHashes, hash, keep) {
    const list = U.asArray(recentHashes, []);
    list.unshift(hash);
    return list.slice(0, keep === undefined ? 6 : keep);
  }

  function isSpamText(text) {
    return textSignals(text).score >= 40;
  }

  EG.spam = {
    SPAM_TERMS, textSignals, rateDecision, shouldWarn, outboundGuard,
    noteOutbound, isSpamText
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.spam;
})(typeof globalThis !== 'undefined' ? globalThis : this);

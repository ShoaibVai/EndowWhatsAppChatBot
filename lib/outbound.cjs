// ============================================================================
//  Outbound guard. Pure functions, unit-testable outside n8n.
//
//  Rules (the task's list, item for item):
//   1. asks to confirm a field already confirmed, or asks for a filled field
//   2. "Hi <Name>" after the first message of the session
//   3. thank-you beyond the one allowed per conversation
//   4. any forbidden phrase (English, Bangla, Banglish)
//   5. longer than ~3 short sentences (final summary exempt)
//   6. identical to a recent bot message, or the same opener twice in a row
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  // Normalised (lowercase, punctuation stripped) so variants still match.
  const FORBIDDEN = [
    'quick check before we go ahead',
    'quick check before we move ahead',
    'quick check',
    'let me make sure i have your details right',
    'make sure i have your details right',
    'confirm that the details you shared are all correct',
    'confirm all the details are correct',
    'confirm the details you shared',
    'could you confirm all the details',
    'could you confirm the details',
    'anything you would like to add or change',
    'is there anything you would like to add or change',
    'is anything missing on your side',
    'just to confirm',
    'let me confirm',
    'let me quickly confirm',
    'i have your name as',
    'before we go ahead',
    'before we move ahead',
    'i have your programme noted as',
    // Bangla script
    'তথ্যগুলো ঠিক আছে',
    'তথ্য ঠিক আছে কি',
    'কনফার্ম করে দিন',
    'একবার কনফার্ম',
    'আপনার তথ্য ঠিক আছে',
    // Banglish
    'details gulo thik ache',
    'ekbar confirm',
    'confirm kore den',
    'abar confirm',
    'tothyo thik ache'
  ];

  const CONFIRM_RE = /(?:^|[.!?]\s*)(?:is|was|are|were)\s+(?:that|this|these|those|all)\s+(?:correct|right|ok|okay|accurate)\b|\b(?:please|kindly)\s+confirm\b|\bjust to confirm\b|\bto confirm\b|\bconfirm(?:ing)?\s+(?:your|the|all|that|everything)\b|আপনার তথ্য(?:গুলো)? ঠিক|তথ্য(?:গুলো)? ঠিক আছে|details? (?:gulo )?thik ache|confirm kore den|ekbar confirm/i;
  const THANKS_RE = /\b(thanks|thank you|thankyou|thnx|thx|much appreciated|shukriya|dhonnobad)\b|ধন্যবাদ/gi;

  function norm(text) {
    return U.normalizeText(text)
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[^a-z0-9\u0980-\u09ff' ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function sentencesOf(text) {
    const t = U.str(text);
    if (!t) return [];
    return t
      .replace(/\n+/g, ' ')
      .split(/(?<=[.!?।])\s+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function openerOf(text) {
    const s = U.str(text).trim();
    if (!s) return '';
    const first = s.split(/[\n.!?।]/)[0];
    return norm(first).split(' ').slice(0, 2).join(' ');
  }

  function thanksCount(text) {
    const m = U.str(text).match(THANKS_RE);
    return m ? m.length : 0;
  }

  function matchesForbidden(text) {
    const n = norm(text);
    const hits = [];
    for (const p of FORBIDDEN) {
      if (n.indexOf(norm(p)) > -1 && hits.indexOf(p) < 0) hits.push(p);
    }
    const cm = U.str(text).match(CONFIRM_RE);
    if (cm && hits.indexOf('__reconfirm__') < 0) hits.push('__reconfirm__');
    return hits;
  }

  const ASK_PATTERNS = [
    { field: 'name', re: /(?:what(?:'s| is)?|send|tell me|share|give me).{0,40}(?:full name|passport name|name as on|name exactly|your name)|(?:full name|passport name).{0,25}(?:send|tell|share)/i },
    { field: 'last_education', re: /(?:last|highest|most recent)\s+(?:completed\s+)?education|which qualification did you (?:finish|complete)|what did you (?:complete|finish) last/i },
    { field: 'programme_level', re: /(?:which|what)\s+(?:level|programme level|program\b)|(?:are you|do you|should i)[^?]{0,40}(?:bachelor|master|phd|language course)[^?]{0,10}\?|(?:which one|what level)/i },
    { field: 'programme_field', re: /(?:which|what)\s+(?:subject|field|major|subject area|department)|(?:what).{0,20}(?:study|major)/i },
    { field: 'country', re: /(?:which|what)\s+country|where are you (?:from|based|living)/i },
    { field: 'dob', re: /date of birth|\bdob\b|when were you born|your birthday/i },
    { field: 'language', re: /(?:have you|did you|do you have|what(?:'s| is)?|any).{0,30}(?:ielts|toefl|pte|duolingo|english test|english score|cefr)|(?:ielts|english test)\s*(?:score|band)?[^?]{0,20}\?/i },
    { field: 'intake', re: /(?:which|what)\s+intake|(?:when).{0,25}(?:start|begin)|which semester|preferred intake/i },
    { field: 'hsc', re: /\bhsc\b|higher secondary/i },
    { field: 'ssc', re: /\bssc\b/i },
    { field: 'bachelor', re: /bachelor|cgpa/i },
    { field: 'masters', re: /master'?s|master’s/i }
  ];

  function hasValue(state, field) {
    return !!(EG.leadstate && EG.leadstate.hasValue(state || { fields: {} }, field));
  }

  function askedFieldsIn(text) {
    const out = [];
    const sents = sentencesOf(text);
    for (const s of sents) {
      const isQuestion = /\?/.test(s) || /(?:please|kindly|send|share|tell me|give me)\b/i.test(s);
      if (!isQuestion) continue;
      for (const p of ASK_PATTERNS) {
        if (p.re.test(s) && !out.some(function (o) { return o.field === p.field; })) {
          out.push({ field: p.field, sentence: s });
        }
      }
    }
    return out;
  }

  function firstWord(text) {
    const n = norm(text);
    return n.split(' ')[0] || '';
  }

  function validate(input) {
    const text = U.str(input.text);
    const state = input.state || { fields: {} };
    const history = U.asArray(input.history, []).map(function (h) { return typeof h === 'string' ? h : (h && h.text) || ''; });
    const isFirst = input.isFirst === true;
    const isSummary = input.isSummary === true;
    const language = U.str(input.language || 'en');
    const maxChars = U.int(input.maxChars, 520);
    const maxQuestions = U.int(input.maxQuestions, EG.util && EG.util.MAX_QUESTIONS_DEFAULT ? EG.util.MAX_QUESTIONS_DEFAULT : 3);
    const isPacked = input.isPacked === true;
    const violations = [];
    const add = function (code, detail, feedback) {
      violations.push({ code: code, detail: detail || '', feedback: feedback || '' });
    };

    if (!text) add('empty', 'empty reply', 'Write one short reply.');

    // 4. forbidden phrases ---------------------------------------------------
    const forbidden = matchesForbidden(text);
    if (forbidden.length) {
      const shown = forbidden.filter(function (f) { return f !== '__reconfirm__'; });
      if (shown.length) add('forbidden_phrase', shown.join(' | '), 'Remove this phrasing entirely: ' + shown.join('; '));
      if (forbidden.indexOf('__reconfirm__') > -1) add('reconfirm', 'confirmation sentence', 'Do not ask the user to confirm anything.');
    }

    // 1. re-ask / re-confirm ------------------------------------------------
    const asked = askedFieldsIn(text);
    for (const a of asked) {
      if (hasValue(state, a.field)) {
        add('reask:' + a.field, a.sentence, 'Do not ask for ' + a.field + '; it is already known.');
      }
    }
    if (!input.isSummary && U.int(state.confirmations, 0) >= 1 && CONFIRM_RE.test(text)) {
      add('confirm_twice', 'second confirmation', 'Only one confirmation is allowed per conversation.');
    }
    if (state.confirm_disabled === true && CONFIRM_RE.test(text)) {
      add('confirm_disabled', 'confirmation after opt-out', 'The user asked you to stop confirming.');
    }

    // 2. greeting -----------------------------------------------------------
    const name = U.str((input.name || ''));
    const greeting = /^(hi|hello|hey|dear|assalam|salam|good morning|good afternoon|good evening)\b/i.test(text.trim());
    if (greeting && !isFirst) {
      const first = name ? U.normalizeText(name).split(' ')[0] : '';
      if (!name || (first && norm(text).indexOf(' ' + first) > -1)) {
        add('greeting_name', text.split(/[\n.!?]/)[0], 'Do not greet with a name after the first message. Start with the content.');
      }
    }
    if (greeting && isFirst && /^(hi|hello|hey)\b[^.!?]{0,30}\b(hi|hello|hey)\b/i.test(text)) {
      add('greeting_name', 'double greeting', 'Greet once.');
    }

    // 3. thanks -------------------------------------------------------------
    const thanks = thanksCount(text);
    const budget = U.int(input.thanksBudget, 1);
    if (thanks + U.int(state.thanks_used, 0) > budget) {
      add('thanks_overflow', 'too many thank-yous', 'Remove the thank-you; the conversation already used its one acknowledgement.');
    } else if (thanks > 0 && input.thanksEarned !== true) {
      add('thanks_unearned', 'unearned thank-you', 'Remove the thank-you; acknowledge with a specific reaction instead.');
    }

    // 5. length -------------------------------------------------------------
    // A packed intake message deliberately lists every remaining question in
    // one bubble with a worked example; length and question-count rules that
    // keep normal replies tight would block it.
    const sents = sentencesOf(text).filter(function (s) { return /\w|[\u0980-\u09ff]/.test(s); });
    if (!isSummary && !isPacked) {
      if (sents.length > 3) add('too_long', sents.length + ' sentences', 'Cut to at most three short sentences.');
      if (text.length > maxChars) add('too_long_chars', text.length + ' chars', 'Shorten to under ' + maxChars + ' characters.');
    }
    const qs = (text.match(/\?/g) || []).length;
    if (!isSummary && !isPacked && qs > maxQuestions) add('too_many_questions', qs + ' questions', 'Ask at most ' + maxQuestions + ' question.');
    if (U.str(language) === 'bn' && !/[\u0980-\u09FF]/.test(text)) add('language_mismatch', 'expected Bengali', 'Reply in Bengali.');
    if (U.str(language) === 'banglish' && /[\u0980-\u09FF]/.test(text)) add('language_mismatch', 'expected Banglish (Latin script)', 'Reply in romanised Banglish without Bengali script.');

    // 6. repetition ---------------------------------------------------------
    const n = norm(text);
    for (const h of history) {
      if (h && norm(h) === n) add('duplicate_message', 'same as a recent message', 'Say it differently; this exact message was already sent.');
    }
    // Cross-window guard: the 5-minute history lookup cannot see an older
    // proactive nudge, so compare against the conversation's persisted recent
    // outbound hashes (same hash function recordOutbound writes).
    const recentHashes = U.asArray(input.recentHashes, []);
    if (recentHashes.length && recentHashes.indexOf(U.hash(U.normalizeText(text))) > -1) {
      add('duplicate_message', 'same as a recent message', 'Say it differently; this exact message was already sent.');
    }
    const prev = history.length ? history[history.length - 1] : '';
    if (prev && openerOf(prev) === openerOf(text) && !isFirst) {
      add('same_opener', openerOf(text), 'Start with a different word than the previous message.');
    }
    if (input.previousTemplateId && input.templateId && input.previousTemplateId === input.templateId && !/^engine/.test(input.templateId)) {
      add('same_template', input.templateId, 'Use another variation.');
    }

    return {
      ok: violations.length === 0,
      violations: violations,
      feedback: violations.map(function (v) { return '- ' + v.feedback; }).filter(Boolean).join('\n')
    };
  }

  // Static, guard-safe wording for the categories that are not questions. The
  // repair path must never call `leadstate.nextQuestion` for these: it would
  // append an unrelated intake question to a follow-up or a hand-off notice.
  const CATEGORY_FALLBACK = {
    followup: {
      en: 'Your application is still open — send the next detail whenever you can.',
      bn: 'আপনার আবেদন এখনো চালু আছে — সময় পেলে পরের তথ্যটি পাঠান।',
      banglish: 'Apnar application ekhono open ache — time pele porer detail ta pathan.'
    },
    counselor_assigned: {
      en: 'A counselor has your file and will message you here.',
      bn: 'একজন কাউন্সেলর আপনার ফাইল পেয়েছেন, এখানেই মেসেজ দেবেন।',
      banglish: 'Ekjon counselor apnar file peyechen, ekhanei message deben.'
    },
    spam_warning: {
      en: 'I can only help with South Korea study questions.',
      bn: 'আমি শুধু দক্ষিণ কোরিয়ায় পড়াশোনার প্রশ্নে সাহায্য করতে পারি।',
      banglish: 'Ami shudhu South Korea study question e help korte pari.'
    },
    rate_limited: {
      en: 'You are sending messages faster than I can reply. Give me a few minutes.',
      bn: 'আপনি খুব দ্রুত মেসেজ পাঠাচ্ছেন। কয়েক মিনিট সময় দিন।',
      banglish: 'Apni khub fast message pathacchen. Koyek minute time din.'
    },
    human_takeover: {
      en: 'A counselor will take this over and reply here.',
      bn: 'একজন কাউন্সেলর এটি দেখবেন এবং এখানেই উত্তর দেবেন।',
      banglish: 'Ekjon counselor eta dekhe ekhanei reply deben.'
    },
    closing: {
      en: 'Closing this for now — message again whenever you need us.',
      bn: 'এখন বন্ধ করছি — প্রয়োজন হলে আবার মেসেজ দিন।',
      banglish: 'Ekhon bondho korchi — dorkar hole abar message din.'
    },
    media_received: {
      en: 'I received your file. Please type your question so I can help properly.',
      bn: 'আপনার ফাইলটি পেয়েছি। ঠিকভাবে সাহায্য করতে প্রশ্নটি লিখে পাঠান।',
      banglish: 'Apnar file ta peyechi. Thikvabe help korte question ta likhe pathan.'
    },
    error: {
      en: 'One moment — I am getting a counselor to help with this.',
      bn: 'এক মুহূর্ত — একজন কাউন্সেলরকে জানাচ্ছি।',
      banglish: 'Ek minute — ekjon counselor ke janacchi.'
    }
  };

  function categoryFallback(category, language) {
    const key = U.str(category);
    const row = CATEGORY_FALLBACK[key] || CATEGORY_FALLBACK.error;
    const lang = U.str(language || 'en');
    return row[lang] || row.en;
  }

  EG.outbound = {
    FORBIDDEN, CONFIRM_RE, THANKS_RE, CATEGORY_FALLBACK,
    norm, sentencesOf, openerOf, thanksCount, matchesForbidden, askedFieldsIn,
    firstWord, validate, categoryFallback
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.outbound;
})(typeof globalThis !== 'undefined' ? globalThis : this);

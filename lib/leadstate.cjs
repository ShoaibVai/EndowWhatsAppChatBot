// ============================================================================
//  Lead state: one record per phone number, per field
//    { value, source: 'user_typed'|'model'|'inferred', confirmed, asked_at }
//
//  Rules enforced here (never in a prompt):
//   - never ask for a field that has a value
//   - a clearly typed value is accepted silently and marked confirmed
//   - a correction overwrites, acknowledges and moves on
//   - "stop asking me to confirm" disables confirmations for the session
//   - at most one confirmation sentence per conversation
//
//  Pure: no Node APIs, safe inside an n8n Code node.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  if (!EG.kb && typeof require === 'function') { try { require('./kb.cjs'); } catch (e) {} }
  const U = EG.util;

  const LEVELS = ['EAP', 'KLP', 'BACHELORS', 'MASTERS', 'PHD'];
  const LEVEL_LABEL = { EAP: 'EAP', KLP: 'KLP', BACHELORS: "Bachelor's", MASTERS: "Master's", PHD: 'PhD' };
  const LEVEL_TO_PROGRAM = { BACHELORS: 'BACHELOR', MASTERS: 'MASTER', PHD: 'PHD', EAP: 'EAP', KLP: 'KLP' };
  const EG_ASK_SAME_FIELD_MAX = 4; // maximum allowed repeated questions for same field
  const PROGRAM_TO_LEVEL = { BACHELOR: 'BACHELORS', MASTER: 'MASTERS', PHD: 'PHD', EAP: 'EAP', KLP: 'KLP' };
  const EDU_KEYS = ['ssc', 'hsc', 'bachelor', 'masters', 'phd', 'diploma', 'other'];

  // A lead's "last completed education" decides which academic block we ask
  // for. The values are deliberately the same words a student would use.
  const LAST_EDU = ['SSC', 'HSC', 'BACHELORS', 'MASTERS', 'PHD', 'DIPLOMA', 'OTHER'];
  const LAST_EDU_LABEL = {
    SSC: 'SSC', HSC: 'HSC', BACHELORS: "Bachelor's", MASTERS: "Master's",
    PHD: 'PhD', DIPLOMA: 'Diploma', OTHER: 'Other'
  };
  const LAST_EDU_TO_KEY = {
    SSC: 'ssc', HSC: 'hsc', BACHELORS: 'bachelor', MASTERS: 'masters',
    PHD: 'phd', DIPLOMA: 'diploma', OTHER: 'other'
  };
  const KEY_TO_LAST_EDU = {
    ssc: 'SSC', hsc: 'HSC', bachelor: 'BACHELORS', masters: 'MASTERS',
    phd: 'PHD', diploma: 'DIPLOMA', other: 'OTHER'
  };
  const EDU_RANK = { other: 0, diploma: 1, ssc: 2, hsc: 3, bachelor: 4, masters: 5, phd: 6 };
  const STUDENT_EDU_LABEL = {
    ssc: 'SSC', hsc: 'HSC', bachelor: 'Bachelor', masters: 'Master',
    phd: 'PhD', diploma: 'Diploma', other: 'Other'
  };

  // What each completed qualification opens up. `review` means the bot does
  // not guess: it collects the academic block and hands the case to a counselor.
  const BRANCH = {
    BACHELORS: { branch: 'GRADUATE', levels: ['MASTERS', 'PHD'], review: false, records: ['hsc', 'bachelor'] },
    HSC: { branch: 'UNDERGRAD', levels: ['BACHELORS', 'EAP', 'KLP'], review: false, records: ['ssc', 'hsc'], dob: true },
    MASTERS: { branch: 'POSTGRAD', levels: ['PHD'], review: true, records: ['bachelor', 'masters'] },
    PHD: { branch: 'DOCTORAL', levels: [], review: true, records: ['bachelor', 'masters'] },
    SSC: { branch: 'SECONDARY', levels: ['EAP', 'KLP'], review: true, records: ['ssc'], dob: true },
    DIPLOMA: { branch: 'DIPLOMA', levels: ['BACHELORS', 'EAP', 'KLP'], review: true, records: ['diploma'], dob: true },
    OTHER: { branch: 'OTHER', levels: [], review: true, records: ['other'], dob: true }
  };

  const ASK_ORDER = [
    'programme_level', 'last_education', 'programme_field', 'country',
    'ssc', 'hsc', 'bachelor', 'masters', 'phd', 'diploma', 'other',
    'language', 'intake', 'name', 'phone', 'dob'
  ];

  // Core qualification fields: target programme + last completed education & its
  // result/passing year + English test status + full name + date of birth, plus a
  // WhatsApp number so a counselor can follow up. Optional fields (subject,
  // country, intake) are captured silently whenever volunteered.
  const CORE_REQUIRED = ['programme_level', 'last_education', 'language', 'name', 'dob'];
  const REQUIRED = {
    EAP: CORE_REQUIRED,
    KLP: CORE_REQUIRED,
    BACHELORS: CORE_REQUIRED,
    MASTERS: CORE_REQUIRED,
    PHD: CORE_REQUIRED
  };

  const FIELD_LABELS = {
    name: 'full name on your passport',
    last_education: 'last completed education',
    dob: 'date of birth',
    phone: 'phone number',
    language: 'English proficiency',
    hsc: 'HSC result',
    ssc: 'SSC result',
    bachelor: "bachelor's result",
    masters: "master's result",
    phd: 'PhD result',
    diploma: 'diploma result',
    other: 'last education result'
  };

  // Unified prompts. One message asks for a related block; the parser fills
  // every field it can and the next prompt only covers what is still missing.
  const PROMPT_ORDER = ['edu_snapshot', 'final_details'];
  const PROMPT_LABEL = {
    edu_snapshot: 'education snapshot',
    final_details: 'final details'
  };

  const COUNTRIES = {
    bangladesh: 'Bangladesh', bangladeshi: 'Bangladesh', bd: 'Bangladesh',
    india: 'India', indian: 'India',
    nepal: 'Nepal', nepali: 'Nepal', nepalese: 'Nepal',
    pakistan: 'Pakistan', pakistani: 'Pakistan',
    'sri lanka': 'Sri Lanka', 'sri lankan': 'Sri Lanka',
    vietnam: 'Vietnam', vietnamese: 'Vietnam',
    philippines: 'Philippines', filipino: 'Philippines', pinoy: 'Philippines',
    china: 'China', chinese: 'China',
    japan: 'Japan', japanese: 'Japan',
    malaysia: 'Malaysia', malaysian: 'Malaysia',
    indonesia: 'Indonesia', indonesian: 'Indonesia',
    thailand: 'Thailand', thai: 'Thailand',
    myanmar: 'Myanmar', burma: 'Myanmar',
    cambodia: 'Cambodia', cambodian: 'Cambodia',
    uzbekistan: 'Uzbekistan', kazakhstan: 'Kazakhstan',
    nigeria: 'Nigeria', nigeria: 'Nigeria', ghana: 'Ghana', kenya: 'Kenya',
    egypt: 'Egypt', mongolia: 'Mongolia',
    'south korea': 'South Korea', korea: 'South Korea', korean: 'South Korea',
    // Other study destinations we do NOT process. Listed so a bare country
    // name is never mistaken for a person's name, and so a student naming one
    // is recognised as a country (Fix 4 destination notice).
    canada: 'Canada', canadian: 'Canada',
    usa: 'United States', 'u.s.a': 'United States', 'u.s': 'United States', 'united states': 'United States', america: 'United States', american: 'United States',
    uk: 'United Kingdom', 'u.k': 'United Kingdom', 'united kingdom': 'United Kingdom', britain: 'United Kingdom', british: 'United Kingdom', england: 'United Kingdom',
    australia: 'Australia', australian: 'Australia', 'new zealand': 'New Zealand',
    germany: 'Germany', german: 'Germany', france: 'France', french: 'France',
    italy: 'Italy', italian: 'Italy', spain: 'Spain', spanish: 'Spain',
    netherlands: 'Netherlands', dutch: 'Netherlands', holland: 'Netherlands',
    sweden: 'Sweden', swedish: 'Sweden', norway: 'Norway', denmark: 'Denmark',
    finland: 'Finland', ireland: 'Ireland', irish: 'Ireland',
    singapore: 'Singapore', singaporean: 'Singapore',
    uae: 'United Arab Emirates', 'u.a.e': 'United Arab Emirates', dubai: 'United Arab Emirates', 'united arab emirates': 'United Arab Emirates',
    'saudi arabia': 'Saudi Arabia', qatar: 'Qatar',
    poland: 'Poland', polish: 'Poland', hungary: 'Hungary', romania: 'Romania',
    turkey: 'Turkey', turkish: 'Turkey', 'south africa': 'South Africa'
  };

  // Countries we do not process as study destinations. They must never be
  // read as a person's name, and "study in X" must not overwrite the current
  // country (only "from/live in/based in X" does).
  const OTHER_DEST_KEYS = new Set([
    'canada', 'canadian', 'usa', 'u.s.a', 'u.s', 'united states', 'america', 'american',
    'uk', 'u.k', 'united kingdom', 'britain', 'british', 'england',
    'australia', 'australian', 'new zealand', 'germany', 'german', 'france', 'french',
    'italy', 'italian', 'spain', 'spanish', 'netherlands', 'dutch', 'holland',
    'sweden', 'swedish', 'norway', 'denmark', 'finland', 'ireland', 'irish',
    'singapore', 'singaporean', 'uae', 'u.a.e', 'dubai', 'united arab emirates',
    'saudi arabia', 'qatar', 'poland', 'polish', 'hungary', 'romania',
    'turkey', 'turkish', 'south africa'
  ]);

  const SUBJECTS = [
    'computer science', 'software engineering', 'information technology', 'data science',
    'artificial intelligence', 'cyber security', 'electrical engineering', 'electronic engineering',
    'mechanical engineering', 'civil engineering', 'chemical engineering', 'industrial engineering',
    'engineering', 'business administration', 'business', 'management', 'accounting', 'finance',
    'economics', 'marketing', 'nursing', 'medicine', 'pharmacy', 'public health',
    'architecture', 'design', 'fashion design', 'law', 'psychology', 'biotechnology',
    'microbiology', 'chemistry', 'physics', 'mathematics', 'statistics', 'agriculture',
    'hospitality', 'tourism', 'media', 'journalism', 'international relations', 'education'
  ];

  const SUBJECT_ALIASES = {
    cse: 'Computer Science', cs: 'Computer Science',
    bba: 'Business Administration', 'computer science and engineering': 'Computer Science',
    'কম্পিউটার সায়েন্স': 'Computer Science', 'সিএসই': 'Computer Science',
    'ইঞ্জিনিয়ারিং': 'Engineering', 'ব্যবসা': 'Business', 'বিবিএ': 'Business Administration',
    'ডেটা সায়েন্স': 'Data Science', 'বায়োটেক': 'Biotechnology'
  };

  const CITY_COUNTRY = {
    dhaka: 'Bangladesh', chattogram: 'Bangladesh', chittagong: 'Bangladesh', sylhet: 'Bangladesh',
    khulna: 'Bangladesh', rajshahi: 'Bangladesh', 'ঢাকা': 'Bangladesh', 'চট্টগ্রাম': 'Bangladesh',
    kolkata: 'India', delhi: 'India', mumbai: 'India', chennai: 'India', bangalore: 'India',
    kathmandu: 'Nepal', 'কাঠমান্ডু': 'Nepal', colombo: 'Sri Lanka', karachi: 'Pakistan', lahore: 'Pakistan',
    hanoi: 'Vietnam', manila: 'Philippines', 'kuala lumpur': 'Malaysia', seoul: 'South Korea'
  };

  const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

  function normalizeDigits(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[০-৯]/g, function (d) {
      return String(BN_DIGITS.indexOf(d));
    });
  }

  function normText(value) {
    return normalizeDigits(U.str(value)).toLowerCase();
  }

  const HUMAN_WORDS = ['human', 'agent', 'counselor', 'counsellor', 'advisor', 'adviser', 'real person', 'manush', 'talk to someone', 'speak to someone', 'call me'];

  // ------------------------------------------------------------------ helpers
  function nowOf(v) {
    return v === undefined || v === null ? Date.now() : U.num(v, Date.now());
  }

  function clone(state) {
    return JSON.parse(JSON.stringify(state || {}));
  }

  function empty(now) {
    return {
      fields: {},
      confirm_disabled: false,
      confirmations: 0,
      confirm_used_for: [],
      thanks_used: 0,
      summary_sent: false,
      handoff: false,
      corrections: 0,
      turns: 0,
      notes: [],
      last_openers: [],
      last_affirmations: [],
      last_question: '',
      pending: null,
      first_seen_ms: nowOf(now),
      last_turn_ms: nowOf(now)
    };
  }

  function entryOf(state, field) {
    return (state && state.fields && state.fields[field]) || null;
  }

  function rawValue(state, field) {
    const e = entryOf(state, field);
    return e ? e.value : null;
  }

  function isRecordComplete(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (rec.gpa === null || rec.gpa === undefined) return false;
    if (rec.scale === null || rec.scale === undefined) return false;
    if (rec.year === null || rec.year === undefined) return false;
    return true;
  }

  function isLanguageComplete(v) {
    if (!v || typeof v !== 'object' || !v.test) return false;
    if (v.test === 'IELTS' || v.test === 'TOEFL' || v.test === 'PTE' || v.test === 'Duolingo') {
      return v.score !== null && v.score !== undefined;
    }
    if (v.test === 'CEFR') return !!v.cefr;
    return true;
  }

  function isCompleteValue(field, value) {
    if (EDU_KEYS.indexOf(field) > -1) return isRecordComplete(value);
    if (field === 'language') return isLanguageComplete(value);
    return value !== null && value !== undefined && value !== '';
  }

  function hasValue(state, field) {
    const v = rawValue(state, field);
    if (v === null || v === undefined || v === '') return false;
    if (EDU_KEYS.indexOf(field) > -1) return isRecordComplete(v);
    if (field === 'language') return isLanguageComplete(v);
    if (typeof v === 'object') return Object.keys(v).length > 0;
    return !U.isBlank(v);
  }

  function levelOf(state) {
    return rawValue(state, 'programme_level') || '';
  }

  function lastEducationOf(state) {
    return rawValue(state, 'last_education') || '';
  }

  function branchInfo(state) {
    return BRANCH[lastEducationOf(state)] || null;
  }

  function educationBranch(state) {
    const b = branchInfo(state);
    return b ? b.branch : 'UNKNOWN';
  }

  function allowedLevels(state) {
    const b = branchInfo(state);
    return b ? b.levels.slice() : LEVELS.slice();
  }

  function eligibilityFor(state) {
    const b = branchInfo(state);
    if (!b) return 'PENDING';
    const level = levelOf(state);
    if (!level) return 'PENDING';
    if (b.levels.indexOf(level) > -1) return 'ELIGIBLE';
    if (b.review) return 'COUNSELOR_REVIEW';
    return 'NOT_ELIGIBLE';
  }

  function requiredFor(level) {
    return REQUIRED[level] || REQUIRED.BACHELORS;
  }

  function askOrderFor(level) {
    return ['programme_level', 'last_education', 'language', 'name', 'dob'];
  }

  function requiredForState(state) {
    const out = [];
    // Require target program whenever the completed qualification opens valid tracks
    // (for PhD / Other where allowedLevels is empty, it goes straight to counselor review).
    if (allowedLevels(state).length > 0) out.push('programme_level');
    out.push('last_education');
    const lastKey = LAST_EDU_TO_KEY[lastEducationOf(state)];
    if (lastKey && out.indexOf(lastKey) < 0) out.push(lastKey);
    out.push('language', 'name', 'dob');
    // Every completed intake collects a WhatsApp number before handoff, even on
    // an "@c.us" chat, so the counselor has an explicit follow-up contact. Set
    // EG_ASK_PHONE=false to opt out.
    if (state && state.needs_phone === true) out.push('phone');
    return out;
  }

  function askOrderForState(state) {
    const out = ['programme_level', 'last_education'];
    const lastKey = LAST_EDU_TO_KEY[lastEducationOf(state)];
    if (lastKey) out.push(lastKey);
    out.push('language', 'name', 'dob');
    if (state && state.needs_phone === true) out.push('phone');
    return out;
  }

  function missing(state) {
    const req = requiredForState(state);
    return askOrderForState(state).filter(function (k) { return req.indexOf(k) > -1 && !hasValue(state, k); });
  }

  function isComplete(state) {
    return missing(state).length === 0;
  }

  /** The missing *part* of a half-filled record, if there is one. */
  function partialSub(state, field) {
    if (EDU_KEYS.indexOf(field) > -1) {
      const rec = rawValue(state, field);
      if (!rec || typeof rec !== 'object') return '';
      if (rec.gpa !== null && rec.gpa !== undefined && (rec.scale === null || rec.scale === undefined)) return 'scale';
      if ((rec.gpa === null || rec.gpa === undefined) && (rec.year !== null && rec.year !== undefined)) return 'gpa';
      if ((rec.year === null || rec.year === undefined) && rec.gpa !== null && rec.gpa !== undefined) return 'year';
      return '';
    }
    if (field === 'language') {
      const lang = rawValue(state, 'language');
      if (!lang || typeof lang !== 'object') return '';
      if ((lang.test === 'IELTS' || lang.test === 'TOEFL' || lang.test === 'PTE' || lang.test === 'Duolingo') && (lang.score === null || lang.score === undefined)) return 'score';
      if (lang.test === 'CEFR' && !lang.cefr) return 'cefr';
    }
    return '';
  }

  function promptOf(state, key, fields, sub, subs) {
    const list = fields.slice();
    return {
      prompt_key: key,
      prompt_label: PROMPT_LABEL[key] || key,
      fields: list,
      field: list[0] || '',
      sub: sub || '',
      subs: subs || null,
      single: list.length === 1,
      branch: educationBranch(state),
      allowed_levels: allowedLevels(state)
    };
  }

  function itemWeight(field, sub) {
    if (field === 'last_education') return 2; // qualification + result/year
    if (EDU_KEYS.indexOf(field) > -1) return sub ? 1 : 2; // partial sub = 1 item, full record = 2 items
    return 1;
  }

  /**
   * The next bundled prompt (maximum 3 related questions/items per message).
   * Dynamically packs any missed/unanswered/unparsed sub-fields first, rolling
   * in the next related fields up to a strict budget of 3 items.
   */
  function nextPrompt(state, opts) {
    const miss = missing(state);
    if (!miss.length) return null;

    // ---- legacy packed mode (only when opts.packed === true is explicitly requested)
    if (opts && opts.packed === true) {
      return {
        prompt_key: 'everything',
        prompt_label: 'everything we still need',
        fields: miss.slice(),
        field: miss[0] || '',
        sub: '',
        subs: null,
        single: false,
        packed: true,
        branch: educationBranch(state),
        allowed_levels: allowedLevels(state)
      };
    }

    const picked = [];
    const subs = {};
    let weightUsed = 0;
    const maxItems = 3;

    for (const field of miss) {
      const sub = partialSub(state, field);
      const w = itemWeight(field, sub);
      if (picked.length > 0 && weightUsed + w > maxItems) break;
      picked.push(field);
      if (sub) subs[field] = sub;
      weightUsed += w;
      if (weightUsed >= maxItems) break;
    }

    if (picked.length === 1 && subs[picked[0]]) {
      return promptOf(state, 'sub', picked, subs[picked[0]], subs);
    }

    const hasAcademic = picked.some(function (f) {
      return f === 'programme_level' || f === 'last_education' || EDU_KEYS.indexOf(f) > -1;
    });
    const hasPersonal = picked.some(function (f) {
      return f === 'name' || f === 'dob' || f === 'phone';
    });
    const key = (hasAcademic && !hasPersonal) ? 'edu_snapshot' : 'final_details';
    return promptOf(state, key, picked, '', Object.keys(subs).length ? subs : null);
  }

  /** Backwards-compatible single-field view of the next prompt. */
  function nextQuestion(state) {
    const p = nextPrompt(state);
    if (!p) return null;
    const sub = p.sub || (p.subs && p.field && p.subs[p.field]) || '';
    return { field: p.field, sub: sub, subs: p.subs || null, prompt_key: p.prompt_key, fields: p.fields };
  }

  function markAsked(state, field, now) {
    const s = clone(state);
    const at = nowOf(now);
    const e = s.fields[field] || { value: null, source: 'user_typed', confirmed: false, asked_at: 0 };
    e.asked_at = at;
    e.ask_count = U.int(e.ask_count, 0) + 1;
    s.fields[field] = e;
    s.last_turn_ms = at;
    return s;
  }

  function markThanks(state) {
    const s = clone(state);
    s.thanks_used = U.int(s.thanks_used, 0) + 1;
    return s;
  }

  function disableConfirmations(state) {
    const s = clone(state);
    s.confirm_disabled = true;
    s.notes = U.asArray(s.notes, []).concat(['confirmations_disabled_by_user']);
    return s;
  }

  function markSummary(state) {
    const s = clone(state);
    s.summary_sent = true;
    s.handoff = true;
    return s;
  }

  // -------------------------------------------------------------- normalisers
  function titleCase(s) {
    return String(s || '').split(/\s+/).filter(Boolean).map(function (w) {
      return w.length <= 2 && /^[a-z]+$/i.test(w) && ['in', 'of', 'and'].indexOf(w.toLowerCase()) > -1
        ? w.toLowerCase()
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(' ');
  }

  function normalizeLevel(v) {
    const s = normText(v);
    if (!s) return '';
    if (/ব্যাচেলর|স্নাতক(?!োত্তর)/.test(s)) return 'BACHELORS';
    if (/মাস্টার্স|স্নাতকোত্তর/.test(s)) return 'MASTERS';
    if (/পিএইচডি|ডক্টর/.test(s)) return 'PHD';
    if (/ইএপি/.test(s)) return 'EAP';
    if (/কেএলপি/.test(s)) return 'KLP';
    if (/\bphd\b|doctorate|doctoral|doctor of philosophy/.test(s)) return 'PHD';
    if (/\bklp\b|korean language|topik course|language course.*korean|korean course/.test(s)) return 'KLP';
    if (/\beap\b|english for academic|academic english|english language program/.test(s)) return 'EAP';
    if (/\bmasters?\b|\bmsc\b|\bmba\b|postgrad|post-graduate/.test(s)) return 'MASTERS';
    if (/\bbachelors?\b|undergrad|\bbsc\b|\bba\b|\bbba\b|honours|honors/.test(s)) return 'BACHELORS';
    return '';
  }

  function normalizeLastEducation(v) {
    const s = normText(v);
    if (!s) return '';
    if (/ব্যাচেলর|স্নাতক(?!োত্তর)/.test(s)) return 'BACHELORS';
    if (/মাস্টার্স|স্নাতকোত্তর/.test(s)) return 'MASTERS';
    if (/পিএইচডি|ডক্টর/.test(s)) return 'PHD';
    if (/ডিপ্লোমা|পলিটেকনিক/.test(s)) return 'DIPLOMA';
    if (/এইচএসসি|উচ্চ মাধ্যমিক|এ-লেভেল|ইন্টারমিডিয়েট/.test(s)) return 'HSC';
    if (/এসএসসি|সেকেন্ডারি|ম্যাট্রিক|ও-লেভেল/.test(s)) return 'SSC';
    if (/\bphd\b|doctorate|doctoral|doctor of philosophy/.test(s)) return 'PHD';
    if (/\bmasters?\b|\bmsc\b|\bmba\b|postgrad|post-graduate/.test(s)) return 'MASTERS';
    if (/\bbachelors?\b|undergrad|\bbsc\b|\bba\b|\bbba\b|honours|honors|graduation/.test(s)) return 'BACHELORS';
    if (/\bhsc\b|higher secondary|a[- ]?level|alevel|intermediate/.test(s)) return 'HSC';
    if (/\bssc\b|secondary school|o[- ]?level|olevel|matric/.test(s)) return 'SSC';
    if (/\bdiploma\b|polytechnic/.test(s)) return 'DIPLOMA';
    return 'OTHER';
  }

  function normalizeSubject(v) {
    const s = normText(v)
      .replace(/^(the\s+)?(subject|field|major|course|programme|program)\s*(is|of)?\s*/, '')
      .replace(/^(in|on)\s+/, '')
      .replace(/[.!?]+$/, '')
      .replace(/\s+(te|e|theke)$/, '')
      .trim();
    if (!s || s.length < 2 || s.length > 60) return '';
    if (SUBJECT_ALIASES[s]) return SUBJECT_ALIASES[s];
    return titleCase(s);
  }

  function normalizeCountry(v) {
    const s = normText(v);
    if (!s) return '';
    if (COUNTRIES[s]) return COUNTRIES[s];
    const bn = { 'বাংলাদেশ': 'Bangladesh', 'ভারত': 'India', 'নেপাল': 'Nepal', 'পাকিস্তান': 'Pakistan', 'শ্রীলঙ্কা': 'Sri Lanka', 'ভিয়েতনাম': 'Vietnam', 'ফিলিপাইন': 'Philippines', 'চীন': 'China', 'জাপান': 'Japan' };
    if (bn[s]) return bn[s];
    const without = s.replace(/\b(i am|i'm|im|from|live in|living in|based in|in|theke|the)\b/g, ' ').replace(/(?:থেকে|এ|তে)/g, ' ').replace(/[^\u0980-\u09ffa-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (COUNTRIES[without]) return COUNTRIES[without];
    if (bn[without]) return bn[without];
    if (CITY_COUNTRY[without]) return CITY_COUNTRY[without];
    for (const k of Object.keys(COUNTRIES)) {
      if (without === k || without.indexOf(k + ' ') === 0 || without.indexOf(' ' + k) > -1) return COUNTRIES[k];
    }
    for (const k of Object.keys(CITY_COUNTRY)) {
      if (without === k || without.indexOf(k + ' ') === 0 || without.indexOf(' ' + k) > -1) return CITY_COUNTRY[k];
    }
    const named = EG.profile.normalizeCountry(without);
    return named && named !== without ? named : '';
  }

  function parseGpaPair(text) {
    const s = String(text || '');
    const m = s.match(/(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:\/|out\s+of|on\s+(?:a\s+)?scale\s+of)\s*(\d{1,3}(?:[.,]\d{1,2})?)/i);
    if (!m) return null;
    return { gpa: U.num(String(m[1]).replace(',', '.'), null), scale: U.num(String(m[2]).replace(',', '.'), null) };
  }

  function inferScale(gpa, field, text) {
    const s = U.normalizeText(text);
    if (/percentage|percent|%/.test(s) && gpa !== null) return 100;
    if (field === 'ssc' || field === 'hsc') {
      if (gpa === null) return null;
      if (gpa <= 5) return 5;
      if (gpa <= 100) return 100;
      return null;
    }
    if (gpa === null) return null;
    if (gpa <= 4) return 4;
    if (gpa <= 5) return 5;
    if (gpa <= 10) return 10;
    if (gpa <= 100) return 100;
    return null;
  }

  function normalizeRecord(field, v, text) {
    const rec = { year: null, gpa: null, scale: null };
    if (v && typeof v === 'object') {
      rec.year = U.int(v.year !== undefined ? v.year : v.graduation_year, null);
      rec.gpa = U.num(v.gpa !== undefined ? v.gpa : v.cgpa, null);
      rec.scale = U.num(v.scale, null);
    }
    if (rec.year === null) {
      const y = String(text || '').match(/\b(19[89]\d|20\d{2})\b/);
      if (y) rec.year = U.int(y[1], null);
      else {
        const y2 = String(text || '').match(/\b(\d{2})\b/);
        if (y2) {
          // "26" is a 2026 completion, not a GPA or an age. The window is fixed
          // (00-35 -> 2000s) so it does not drift with the current year.
          const yr = U.int(y2[1], null);
          if (yr !== null && yr >= 0 && yr <= 35) rec.year = 2000 + yr;
          else if (yr !== null && yr >= 80) rec.year = 1900 + yr;
        }
      }
    }
    if (rec.gpa === null) {
      const p = parseGpaPair(text);
      if (p) { rec.gpa = p.gpa; if (rec.scale === null) rec.scale = p.scale; }
      else {
        const g = String(text || '').match(/(?:gpa|cgpa|result|grade|জিপিএ|সিজিপিএ|রেজাল্ট)\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,2})?)/i);
        if (g) rec.gpa = U.num(String(g[1]).replace(',', '.'), null);
        else {
          const bare = String(text || '').replace(/\b(?:19[89]\d|20\d{2})\b/g, ' ').match(/(?:^|[,\s])(\d{1,3}(?:[.,]\d{1,2})?)(?=\s|$)/);
          if (bare) {
            const n = U.num(String(bare[1]).replace(',', '.'), null);
            if (n !== null && n <= 100) rec.gpa = n;
          }
        }
      }
    }
    if (rec.scale === null && rec.gpa !== null) rec.scale = inferScale(rec.gpa, field, text);
    // Completion years are plausible from 1980 to 2035 (a future pass-out year
    // is normal for a student still studying) — anything outside is a misread.
    if (rec.year !== null && (rec.year < 1980 || rec.year > 2035)) return { ok: false, reason: 'year_range', value: rec };
    if (rec.gpa !== null && (rec.gpa < 0 || rec.gpa > 100)) return { ok: false, reason: 'gpa_range', value: rec };
    if (rec.scale !== null && (rec.scale <= 0 || rec.scale > 100)) return { ok: false, reason: 'scale_range', value: rec };
    if (rec.gpa !== null && rec.scale !== null && rec.gpa > rec.scale + 0.001) return { ok: false, reason: 'gpa_over_scale', value: rec };
    return { ok: true, value: rec, reason: '' };
  }

  // Bangla / Banglish / English "no test yet" phrasing. The wording model can
  // echo the test name from the pending question ("Score ta bolben?"), so the
  // user's own words win when they plainly say the test is not taken.
  function hasTestNegation(s) {
    if (!s) return false;
    const t = String(s).toLowerCase();
    const a = /(ielts|toefl|pte|duolingo|english|test|আইইএলটিএস|টোফেল|ইংরেজি|টেস্ট)[\s\S]{0,24}?(\bno\b|\bnot\b|\bnever\b|\bnone\b|\bnai\b|\bnei\b|\bna\b|\bdini\b|\bdei\b|\bden\b|নাই|নেই|দিইনি|দেননি|না)/.test(t);
    const b = /(\bno\b|\bnot\b|\bnever\b|\bnone\b|\bnai\b|\bnei\b|\bdini\b|\bdei\b|\bden\b|নাই|নেই)[\s\S]{0,24}?(ielts|toefl|pte|duolingo|english|test|আইইএলটিএস|টোফেল|ইংরেজি|টেস্ট)/.test(t);
    return a || b;
  }

  function normalizeEnglish(v, text) {
    const raw = v && typeof v === 'object' ? v : {};
    const s = U.normalizeText(text || raw.raw || '');
    let test = U.str(raw.test || raw.kind || '').toUpperCase();
    let score = U.num(raw.score, null);
    let cefr = U.str(raw.cefr || '').toUpperCase();
    // A score actually written in the text beats a missing model score, and
    // must be read before the negation check ("ielts 6.5, no problem" is not a
    // "no IELTS" message).
    if (!test) {
      const ts = s.match(/(ielts|আইইএলটিএস|toefl|টোফেল|pte|পিটিই|duolingo|ডুয়োলিঙ্গো)\s*(?:band|score|স্কোর|ব্যান্ড)?\s*[:=]?\s*(\d{1,3}(?:\.\d{1,2})?)/i);
      if (ts) {
        const k = ts[1].toLowerCase();
        test = (k === 'ielts' || k === 'আইইএলটিএস') ? 'IELTS'
          : (k === 'toefl' || k === 'টোফেল') ? 'TOEFL'
          : (k === 'pte' || k === 'পিটিই') ? 'PTE'
          : 'DUOLINGO';
        score = U.num(ts[2], null);
      }
    }
    if (score === null && (test === 'IELTS' || test === 'TOEFL' || test === 'PTE' || test === 'DUOLINGO')) {
      const re = new RegExp(test.toLowerCase() + '\\s*(?:band|score)?\\s*[:=]?\\s*(\\d{1,3}(?:\\.\\d{1,2})?)', 'i');
      const m = s.match(re);
      if (m) score = U.num(m[1], null);
    }
    // Explicit "no test" wording wins over a test name echoed from the prompt.
    if (score === null && hasTestNegation(s)) {
      if (/english medium|\bmoi\b|medium of instruction/.test(s)) test = 'MOI';
      else if (/will take|plan|prepare|prep|dibo|hobe/.test(s) && !/\bnot\s+(?:plan|planning|going|preparing)\b|\bno\s+plan\b|\bdon'?t\s+plan\b|\bna\b|নাই|নেই|dini|dei|den\b/.test(s)) test = 'plan';
      else test = 'none';
      cefr = '';
    } else if (score === null && test && /will take|plan to take|planning|prepare|prep|dibo|hobe/.test(s) && !/diyechi|diyeci|scored|got |peyechi/.test(s)) {
      test = 'plan';
    }
    if (!test) {
      if (/\bnone\b|not taken|no test|haven'?t|didn'?t take|no ielts|no toefl|no english|den nai|dini na|নেই|নাই|দেননি/.test(s)) test = 'none';
      else if (/will take|plan|prepare|prep|dibo|hobe/.test(s) && !/\bnot\s+(?:plan|planning|going|preparing)\b|\bno\s+plan\b|\bdon'?t\s+plan\b/.test(s)) test = 'plan';
      else if (/ielts|আইইএলটিএস/.test(s)) test = 'IELTS';
      else if (/toefl|টোফেল/.test(s)) test = 'TOEFL';
      else if (/\bpte\b|পিটিই/.test(s)) test = 'PTE';
      else if (/duolingo|\bdet\b|ডুয়োলিঙ্গো/.test(s)) test = 'Duolingo';
      else if (/cefr|\bb2\b|\bc1\b|\bc2\b/.test(s)) test = 'CEFR';
      else if (/medium of instruction|\bmoi\b|studied in english|english medium/.test(s)) test = 'MOI';
      else if (/\bnone\b|not taken|no test|haven'?t|didn'?t take|no ielts/.test(s)) test = 'none';
      else if (/will take|plan|prepare|prep|dibo|hobe/.test(s) && !/\bnot\s+(?:plan|planning|going|preparing)\b|\bno\s+plan\b|\bdon'?t\s+plan\b/.test(s)) test = 'plan';
    }
    if (!test) return null;
    const tl = String(test).toLowerCase();
    if (tl === 'none' || tl === 'plan') test = tl;
    else if (tl === 'duolingo') test = 'Duolingo';
    else test = String(test).toUpperCase();
    if ((test === 'IELTS' || test === 'TOEFL' || test === 'PTE' || test === 'Duolingo') && score === null) {
      const re = new RegExp(test.toLowerCase() + '\\s*(?:band|score)?\\s*[:=]?\\s*(\\d{1,3}(?:\\.\\d{1,2})?)', 'i');
      const m = s.match(re);
      if (m) score = U.num(m[1], null);
    }
    if (test === 'CEFR' && !cefr) {
      const m = s.match(/\b([abc][12])\b/i);
      if (m) cefr = m[1].toUpperCase();
    }
    const value = { test: test, score: score, cefr: cefr };
    if (test === 'IELTS' && score !== null && (score < 0 || score > 9)) return { ok: false, reason: 'score_range', value: value };
    if (test === 'TOEFL' && score !== null && (score < 0 || score > 120)) return { ok: false, reason: 'score_range', value: value };
    if (test === 'PTE' && score !== null && (score < 0 || score > 90)) return { ok: false, reason: 'score_range', value: value };
    if (test === 'Duolingo' && score !== null && (score < 0 || score > 160)) return { ok: false, reason: 'score_range', value: value };
    return { ok: true, value: value, reason: '' };
  }

  function normalizeIntakeValue(v, nowMs) {
    const s = U.str(v);
    if (!s) return '';
    return detectIntakeDetailed(s, nowMs === undefined ? nowOf() : nowMs).value;
  }

  function monthFloor(ms) {
    const d = new Date(ms);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }

  function normalizeDob(v) {
    // Single implementation in profile: the student row and the lead state
    // must accept exactly the same date spellings.
    return EG.profile.normalizeDob(v);
  }

  function normalizeName(v) {
    // Profile does the syntax checks; this module adds its larger country map
    // so "Bangladeshi" typed as a name is still rejected.
    const s = EG.profile.normalizeName(v);
    if (!s) return '';
    if (COUNTRIES[U.normalizeText(s)]) return '';
    return s;
  }

  // ---------------------------------------------------------------- extractors
  const LEVEL_WORD = '(phd|doctorate|doctoral|masters?|msc|mba|postgrad|bachelors?|undergrad|bsc|bba|eap|klp|korean language|language course)';

  function occurrences(re, text) {
    const out = [];
    const g = new RegExp(re.source, re.flags.indexOf('g') > -1 ? re.flags : re.flags + 'g');
    let m;
    while ((m = g.exec(text)) !== null) {
      out.push({ index: m.index, end: m.index + m[0].length, text: m[0] });
      if (m.index === g.lastIndex) g.lastIndex++;
    }
    return out;
  }

  function detectTargetLevel(text) {
    const low = normText(text);
    // Bangla / Banglish post-position target cues ("EAP তে যেতে চাই", "Master's করতে চাই")
    const postTarget = low.match(new RegExp('(' + LEVEL_WORD + '|ব্যাচেলর|স্নাতক(?!োত্তর)|মাস্টার্স|স্নাতকোত্তর|পিএইচডি|ডক্টর|ইএপি|কেএলপি)(?:\\s*[-]?\\s*(?:তে|এ|র|ের|e|te|er))?\\s+(?:যেতে\\s*চাই|পড়তে\\s*চাই|পড়তে\\s*চাই|করতে\\s*চাই|ভর্তি\\s*হতে|আবেদন\\s*করতে|নিয়ে\\s*জানতে|নিয়ে\\s*জানতে|আগ্রহী|চাই|jete\\s*chai|porte\\s*chai|korte\\s*chai|bhorti|apply|niye\\s*jante|interested)', 'i'));
    if (postTarget) {
      const norm = normalizeLevel(postTarget[1]);
      if (norm) return norm;
    }
    const bnAll = occurrences(/(ব্যাচেলর|স্নাতক(?!োত্তর)|মাস্টার্স|স্নাতকোত্তর|পিএইচডি|ডক্টর|ইএপি|কেএলপি)/g, low);
    for (const h of bnAll) {
      const after = low.slice(h.end, h.end + 30);
      if (/^\s*(?:শেষ|পাশ|পাস|কমপ্লিট|করেছি|দিয়েছি|দিয়েছি|পাসের|এর\s*পর)/.test(after)) continue;
      return normalizeLevel(h.text);
    }
    const targetRe = new RegExp('(?:want|wanna|would like|apply|applying|study|studying|interested in|looking for|target|pursue|admission (?:in|for)|for (?:a|the)|for|do (?:a|my))\\s+(?:a\\s+|an\\s+|the\\s+)?' + LEVEL_WORD, 'gi');
    const hits = occurrences(targetRe, low);
    if (hits.length) {
      const norm = normalizeLevel(hits[0].text);
      if (norm) return norm;
    }
    const completedRe = new RegExp('(?:finished|completed|did|graduated|have (?:a|an)|hold|done with|passed)(?:\\s+(?:in\\s+(?:19[89]\\d|20\\d{2})|on|with|from|my|a|an|the)){0,4}\\s+' + LEVEL_WORD, 'gi');
    const postCompletedRe = new RegExp(LEVEL_WORD + '\\s+(?:শেষ|পাশ|পাস|কমপ্লিট|করেছি|দিয়েছি|দিয়েছি|sesh|pass|complete|korechi|diyechi)', 'gi');
    const completedIdx = occurrences(completedRe, low).map(function (h) { return h.index; })
      .concat(occurrences(postCompletedRe, low).map(function (h) { return h.index; }));
    // "bachelor's in computer science" / "masters, business" is a target, not a result
    const courseRe = new RegExp('\\b' + LEVEL_WORD + '\\s*(?:in|of|,|–|-)\\s*[a-z\\u0980-\\u09ff]', 'gi');
    for (const ch of occurrences(courseRe, low)) {
      if (completedIdx.some(function (i) { return ch.index >= i - 2 && ch.index <= i + 60; })) continue;
      const m = ch.text.match(new RegExp(LEVEL_WORD, 'i'));
      const norm = m ? normalizeLevel(m[1]) : '';
      if (norm) return norm;
    }
    // "any info about masters" / "masters" alone
    const all = occurrences(new RegExp(LEVEL_WORD, 'gi'), low);
    const free = all.filter(function (h) {
      const after = low.slice(h.end, h.end + 30);
      if (/^\s*(?:শেষ|পাশ|পাস|কমপ্লিট|করেছি|দিয়েছি|দিয়েছি|sesh|pass|complete|korechi|diyechi)/i.test(after)) return false;
      return !completedIdx.some(function (i) { return h.index >= i - 2 && h.index <= i + 60; });
    });
    if (free.length === 1) {
      const h = free[0];
      const tail = low.slice(h.end, h.end + 35);
      const looksLikeResult = /^\s*(?:in\s+)?(?:19|20)\d{2}\b/.test(tail) || /\b(gpa|cgpa|result|grade)\b/.test(tail);
      if (!looksLikeResult) return normalizeLevel(h.text);
    }
    return '';
  }

  // Numbers that belong to a date of birth or an intake are not education
  // results: "masters in business, march intake, born 2 Jan 2001" must not
  // create a Master's record of 2001 with GPA 2.
  function stripEduNoise(text) {
    let s = String(text || '');
    s = s.replace(/\b(?:born|dob|d\.o\.b|date of birth|জন্ম)\b[^.;\n]*/gi, ' ');
    s = s.replace(/\b(?:intake|admission|session|semester)\b[^.;\n]*/gi, ' ');
    s = s.replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*,?\s*20\d{2}\b/gi, ' ');
    s = s.replace(/\b20\d{2}\s*[-/]\s*(?:0?[1-9]|1[0-2])\b/g, ' ');
    return s;
  }

  function detectEducation(text) {
    const low = text.toLowerCase();
    const out = {};
    const defs = [
      { key: 'ssc', re: /(?<![a-z0-9\u0980-\u09ff])(?:ssc|secondary school certificate|o[- ]?level|matric|এসএসসি|সেকেন্ডারি|ম্যাট্রিক)(?![a-z0-9\u0980-\u09ff])/gi },
      { key: 'hsc', re: /(?<![a-z0-9\u0980-\u09ff])(?:hsc|higher secondary|a[- ]?level|alevel|intermediate|এইচএসসি|উচ্চ মাধ্যমিক|এ-লেভেল|ইন্টারমিডিয়েট)(?![a-z0-9\u0980-\u09ff])/gi },
      { key: 'bachelor', re: /(?<![a-z0-9\u0980-\u09ff])(?:bachelor'?s?|bsc|b\.sc|bba|b\.a\.?|undergrad|graduation|honours|honors|ব্যাচেলর|স্নাতক|বি\.এস\.সি|বিবিএ)(?![a-z0-9\u0980-\u09ff])/gi },
      { key: 'masters', re: /(?<![a-z0-9\u0980-\u09ff])(?:master'?s?|msc|m\.sc|mba|postgrad|post-graduate|মাস্টার্স|স্নাতকোত্তর|এম\.এস\.সি|এমবিএ)(?![a-z0-9\u0980-\u09ff])/gi },
      { key: 'phd', re: /(?<![a-z0-9\u0980-\u09ff])(?:phd|doctorate|doctoral|doctor of philosophy|পিএইচডি|ডক্টর)(?![a-z0-9\u0980-\u09ff])/gi },
      { key: 'diploma', re: /(?<![a-z0-9\u0980-\u09ff])(?:diploma|polytechnic|ডিপ্লোমা|পলিটেকনিক)(?![a-z0-9\u0980-\u09ff])/gi }
    ];
    // Every level keyword, in order, so one segment cannot borrow another's numbers.
    const all = [];
    for (const d of defs) {
      for (const h of occurrences(d.re, low)) all.push({ key: d.key, index: h.index, end: h.end, before: low.slice(Math.max(0, h.index - 45), h.index) });
    }
    all.sort(function (a, b) { return a.index - b.index; });
    for (let i = 0; i < all.length; i++) {
      const hit = all[i];
      if (out[hit.key]) continue;
      if (/\b(?:want|wanna|apply|applying|study|studying|interested in|looking for|for|target|pursue|admission)\b[^.]{0,25}$/.test(hit.before) && !/\b(?:finished|completed|did|graduated|have|hold|done)\b/.test(hit.before)) {
        continue; // target level, not a completed result
      }
      const from = hit.index;
      const to = i + 1 < all.length ? all[i + 1].index : Math.min(low.length, hit.end + 80);
      const window = stripEduNoise(low.slice(from, to));
      const rec = normalizeRecord(hit.key, null, window);
      if (!rec.ok) continue;
      if (rec.value.year === null && (/\b(?:finished|completed|did|graduated|passed|done)\b/.test(hit.before) || /(?:পাশ|পাস|সম্পন্ন|শেষ|করেছি|সালে)/.test(hit.before + ' ' + window))) {
        const preStart = Math.max(i > 0 ? all[i - 1].end : 0, hit.index - 45);
        const preWin = stripEduNoise(low.slice(preStart, hit.index));
        const preRec = normalizeRecord(hit.key, null, preWin);
        if (preRec.ok && preRec.value.year !== null) rec.value.year = preRec.value.year;
      }
      if (rec.value.gpa === null && rec.value.year === null) continue;
      out[hit.key] = rec.value;
    }
    // a bare GPA pair with no level word: attach to the level just mentioned nearby
    if (!Object.keys(out).length) {
      const pair = parseGpaPair(low);
      if (pair) {
        const near = occurrences(/\b(ssc|hsc|bachelor'?s?|master'?s?)\b/gi, low);
        if (near.length === 1) {
          const key = near[0].text.indexOf('ssc') === 0 ? 'ssc' : near[0].text.indexOf('hsc') === 0 ? 'hsc' : near[0].text.indexOf('master') === 0 ? 'masters' : 'bachelor';
          out[key] = { year: null, gpa: pair.gpa, scale: pair.scale };
        }
      }
    }
    return out;
  }

  function detectLastEducation(text) {
    const low = normText(text);
    const explicit = low.match(/(?:last|highest|most recent)\s+(?:completed\s+)?education\s*(?:is|was|:)?\s*([a-z\u0980-\u09ff ]{2,30})/);
    if (explicit) {
      const v = normalizeLastEducation(explicit[1]);
      if (v) return v;
    }
    const done = low.match(/(?:completed|finished|passed|graduated|did|have|hold|done with|done|graduate of)(?:\s+(?:in\s+(?:19[89]\d|20\d{2})|on|with|from|my|a|an|the)){0,4}\s+(ssc|hsc|higher secondary|bachelor'?s?|bsc|b\.sc|bba|master'?s?|msc|m\.sc|mba|phd|doctorate|diploma|polytechnic)/);
    if (done) return normalizeLastEducation(done[1]);
    // Bangla / Banglish post-position completion ("HSC শেষ করেছি", "Bachelor sesh korechi")
    const postDone = low.match(/(?<![a-z0-9\u0980-\u09ff])(ssc|hsc|higher secondary|bachelor'?s?|bsc|b\.sc|bba|master'?s?|msc|m\.sc|mba|phd|doctorate|diploma|polytechnic|এসএসসি|এইচএসসি|ব্যাচেলর|স্নাতক(?!োত্তর)|মাস্টার্স|স্নাতকোত্তর|পিএইচডি|ডিপ্লোমা)\s+(?:শেষ\s*করেছি|শেষ\s*করে|পাশ\s*করেছি|পাস\s*করেছি|পাস\s*করে|কমপ্লিট\s*করেছি|দিয়েছি|দিয়েছি|sesh\s*korechi|sesh\s*kore|pass\s*korechi|pass\s*kore|complete\s*korechi|diyechi)/i);
    if (postDone) return normalizeLastEducation(postDone[1]);
    const holder = low.match(/\b(?:i am|i'm|im)\s+(?:a\s+|an\s+)?(ssc|hsc|bachelor'?s?|bsc|b\.sc|bba|master'?s?|msc|m\.sc|mba|phd|diploma)\s+(?:graduate|holder|passed|completed)/);
    if (holder) return normalizeLastEducation(holder[1]);

    const re = /(?<![a-z0-9\u0980-\u09ff])(ssc|hsc|higher secondary|bachelor'?s?|bsc|b\.sc|bba|master'?s?|msc|m\.sc|mba|phd|doctorate|diploma|polytechnic|এসএসসি|ম্যাট্রিক|এইচএসসি|উচ্চ মাধ্যমিক|ব্যাচেলর|স্নাতক|বি\.এস\.সি|মাস্টার্স|স্নাতকোত্তর|পিএইচডি|ডিপ্লোমা|পলিটেকনিক)(?![a-z0-9\u0980-\u09ff])/gi;
    const hits = occurrences(re, low);
    const evidenced = [];
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const before = low.slice(Math.max(0, h.index - 30), h.index);
      if (/\b(?:want|wanna|apply|applying|study|studying|interested in|looking for|target|pursue|admission)\b/.test(before)) continue;
      // Only look inside this level's own segment, never inside the next level's.
      const nextAt = i + 1 < hits.length ? hits[i + 1].index : low.length;
      const tail = low.slice(h.end, Math.min(nextAt, h.end + 70));
      if (/\b(19[89]\d|20\d{2})\b/.test(tail) || /(?<![a-z0-9\u0980-\u09ff])(?:gpa|cgpa|result|grade|marks?|জিপিএ|সিজিপিএ|রেজাল্ট)(?![a-z0-9\u0980-\u09ff])/i.test(tail)) {
        const value = normalizeLastEducation(h.text);
        if (value) evidenced.push({ value: value, index: h.index });
      }
    }
    // "SSC 2019, HSC 2021, BSc 2026" means the BSc: the last completed
    // education is the highest level that carries a year or result.
    if (evidenced.length) {
      evidenced.sort(function (a, b) {
        const ra = EDU_RANK[LAST_EDU_TO_KEY[a.value]] || 0;
        const rb = EDU_RANK[LAST_EDU_TO_KEY[b.value]] || 0;
        return rb - ra || b.index - a.index;
      });
      return evidenced[0].value;
    }
    return '';
  }

  function hasCorrectionCue(text) {
    const low = normText(text);
    return /actually|sorry|i mean|i meant|rather|instead|no wait|not .+ but|bhul|thik kore|make it/.test(low) || /আসলে|মানে|ভুল/.test(text);
  }

  function hasTargetCue(text) {
    const low = normText(text);
    return /\b(?:want|wanna|would like|apply|applying|study|studying|interested in|looking for|target|pursue|admission|do (?:a|my)|for (?:a|the))\b/.test(low);
  }

  function hasCompletionCue(text) {
    const low = normText(text);
    return /\b(?:completed|finished|passed|graduated|did|have|hold|done with|done|graduate of)\b/.test(low);
  }

  function hasResultOrYear(text) {
    const low = normText(text);
    return /\b(19[89]\d|20\d{2})\b/.test(low) || /\b(?:gpa|cgpa|result|grade|marks?)\b/.test(low);
  }

  function isLastEducationAnswer(text) {
    if (hasCorrectionCue(text)) return false;
    if (hasCompletionCue(text) || hasResultOrYear(text)) return true;
    if (hasTargetCue(text)) return false;
    const words = normText(text).replace(/[^a-z0-9\u0980-\u09ff ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    return words.length > 0 && words.length <= 3;
  }

  function detectSubject(text) {
    const low = ' ' + normText(text) + ' ';
    for (const alias of Object.keys(SUBJECT_ALIASES)) {
      const re = new RegExp('(?:^|[\\s,.;])' + U.escapeRe(alias) + '(?:$|[\\s,.;])');
      if (re.test(low)) return SUBJECT_ALIASES[alias];
    }
    for (const subj of SUBJECTS) {
      const re = new RegExp('\\b' + U.escapeRe(subj) + '\\b');
      if (re.test(low)) return titleCase(subj);
    }
    const m = text.match(/(?:study|studying|major(?:ing)? in|field is|subject is|degree in|course in)\s+(?:a\s+|an\s+|the\s+)?([A-Za-z][A-Za-z &]{2,40})/i);
    if (m) {
      const candidate = normalizeSubject(m[1]);
      if (candidate && !/korea|abroad|bachelor|master|phd|english|language/i.test(candidate)) return candidate;
    }
    return '';
  }

  const NAME_STOP = ['from', 'in', 'at', 'a', 'an', 'the', 'not', 'here', 'there', 'looking', 'interested', 'planning', 'going', 'applying', 'studying', 'study', 'student', 'currently', 'based', 'living', 'bangladesh', 'india', 'nepal', 'korea', 'just', 'only', 'still', 'fine', 'okay', 'ok', 'yes', 'no', 'sure'];
  const NAME_NON_WORDS = new Set(NAME_STOP.concat([
    'hi', 'hello', 'hey', 'salam', 'salaam', 'assalam', 'assalamu', 'assalamualaikum', 'assalamualikum', 'salamualaikum', 'alaikum', 'walaikum', 'walaikumsalam', 'waalaikumsalam', 'wa', 'namaste', 'namaskar', 'adab', 'alhamdulillah', 'inshaallah', 'mashallah',
    'good', 'morning', 'afternoon', 'evening', 'night', 'bye', 'goodbye', 'thanks', 'thank', 'you', 'please', 'pls', 'plz',
    'k', 'hm', 'hmm', 'yeah', 'yep', 'nope', 'none', 'na', 'nah', 'ha', 'hae', 'thik', 'ache', 'achha', 'again', 'later', 'plan',
    'i', 'im', 'ive', 'id', 'ill', 'me', 'my', 'we', 'our', 'your', 'he', 'she', 'they', 'it', 'this', 'that', 'am', 'is', 'are', 'was', 'were', 'be',
    'dont', 'didnt', 'cant', 'wont', 'havent', 'hasnt', 'thats', 'whats', 'theres', 'heres',
    'have', 'has', 'had', 'do', 'did', 'done', 'want', 'wanna', 'need', 'will', 'would', 'can', 'could', 'should', 'may', 'might',
    'completed', 'finished', 'passed', 'graduated', 'graduate', 'apply', 'tell', 'give', 'show', 'send', 'help', 'stop', 'skip',
    'cancel', 'confirm', 'wrong', 'correct', 'right', 'actually', 'sorry', 'mean', 'meant', 'ready', 'confused', 'asking', 'wondering',
    'human', 'agent', 'counselor', 'counsellor', 'advisor', 'adviser', 'manush', 'manus', 'person', 'someone', 'call',
    'bangladeshi', 'indian', 'nepali', 'nepalese', 'pakistani', 'lankan', 'vietnamese', 'filipino', 'pinoy', 'malaysian', 'chinese', 'japanese', 'korean', 'indonesian', 'thai', 'cambodian', 'burma',
    'ssc', 'hsc', 'olevel', 'alevel', 'intermediate', 'matric', 'bachelor', 'bachelors', 'bsc', 'bba', 'master', 'masters',
    'msc', 'mba', 'phd', 'doctorate', 'doctoral', 'diploma', 'polytechnic', 'undergrad', 'postgrad', 'graduation', 'honours', 'honors',
    'eap', 'klp', 'ielts', 'toefl', 'pte', 'duolingo', 'det', 'cefr', 'moi', 'topik', 'gpa', 'cgpa', 'grade', 'result', 'score', 'english', 'korean',
    'fee', 'fees', 'tuition', 'cost', 'visa', 'deadline', 'scholarship', 'accommodation', 'hostel', 'dorm', 'university', 'uni', 'college', 'intake',
    'spring', 'summer', 'fall', 'autumn', 'winter', 'jan', 'january', 'feb', 'february', 'mar', 'march', 'apr', 'april', 'jun', 'june',
    'jul', 'july', 'aug', 'august', 'sep', 'sept', 'september', 'oct', 'october', 'nov', 'november', 'dec', 'december',
    'computer', 'science', 'engineering', 'business', 'administration', 'cse', 'accounting', 'finance', 'economics', 'marketing', 'management', 'nursing', 'medicine', 'pharmacy', 'architecture', 'design', 'law',
    'ami', 'amar', 'amra', 'apni', 'apnar', 'tumi', 'tomar', 'bhai', 'vai', 'vaia', 'apa', 'apu', 'kemon', 'achen', 'asen',
    'koto', 'kobe', 'kothay', 'kivabe', 'keno', 'ki', 'nai', 'nei', 'dibo', 'hobe', 'chai', 'lagbe', 'dorkar', 'bolen', 'bolun',
    'jabo', 'jete', 'porte', 'porbo', 'porar', 'iccha', 'icche', 'bhalo', 'valo', 'dhonnobad', 'korbo', 'korte', 'te', 'theke',
    // language-switch / reply requests are never a name
    'bangla', 'banglish', 'bengali', 'language', 'speak', 'talk', 'reply', 'answer', 'respond', 'write', 'message', 'likhun', 'likhen', 'kotha',
    'হ্যালো', 'সালাম', 'আসসালামু', 'আলাইকুম', 'আচ্ছা', 'ঠিক', 'আছে', 'হ্যাঁ', 'না', 'ধন্যবাদ', 'ভাই', 'আপু',
    'বাংলা', 'বাংলায়', 'ইংরেজি', 'ইংলিশ', 'ভাষা', 'কথা', 'বলুন', 'বলো', 'লিখুন', 'লিখেন', 'উত্তর',
    'আমি', 'আমার', 'আপনি', 'আপনার', 'তুমি', 'তোমার', 'এইচএসসি', 'এসএসসি', 'ব্যাচেলর', 'স্নাতক', 'মাস্টার্স',
    'স্নাতকোত্তর', 'পিএইচডি', 'ডিপ্লোমা', 'পলিটেকনিক', 'আইইএলটিএস', 'টোফেল', 'জিপিএ', 'সিজিপিএ', 'ফি', 'ভিসা',
    'স্কলারশিপ', 'কোরিয়া', 'বাংলাদেশ'
  ]));

  function isNameWordListValid(candidate, strictBare) {
    const raw = U.str(candidate);
    if (!raw || /[\d০-৯?]/.test(raw)) return false;
    const low = U.normalizeText(raw);
    if (COUNTRIES[low] || CITY_COUNTRY[low] || SUBJECT_ALIASES[low] || SUBJECTS.indexOf(low) > -1) return false;
    const words = low.replace(/[.']/g, '').split(/\s+/).filter(Boolean);
    if (!words.length || words.length > 4) return false;
    const set = strictBare ? NAME_NON_WORDS : null;
    for (const w of words) {
      if (NAME_STOP.indexOf(w) > -1) return false;
      if (set && set.has(w)) return false;
    }
    if (!strictBare) {
      // Even when pending, never treat obvious greetings/edu/test/topic words as a name.
      if (words.some(function (w) { return /^(hi|hello|hey|salam|assalam.*|alaikum|walaikum.*|waalaikum.*|ok|okay|yes|no|none|plan|hsc|ssc|bachelor|bachelors|bsc|bba|master|masters|msc|mba|phd|diploma|ielts|toefl|pte|duolingo|topik|gpa|cgpa|thik|nai|nei|হ্যালো|সালাম|আচ্ছা|না|হ্যাঁ|এইচএসসি|এসএসসি|স্নাতক|মাস্টার্স|ডিপ্লোমা|পিএইচডি)$/.test(w); })) return false;
    }
    return true;
  }

  function detectName(text) {
    const raw = U.str(text);
    if (!raw) return '';
    const wordRe = "(?:[A-Za-z]{1,3}\\.|[A-Za-z\\u0980-\\u09ff][A-Za-z\\u0980-\\u09ff'\\-]*)";
    const explicit = raw.match(new RegExp("(?:my name is|my name'?s|name is|this is|passport name is|full name is|full name\\s*[:=]|name\\s*[:=]|আমার নাম|amar nam|amar naam|(?:^|[,।.;]\\s*)(?:নাম|nam|naam)\\s*[:=]?)\\s+(" + wordRe + "(?:[ \t]+" + wordRe + "){0,3})", 'i'));
    if (explicit) {
      // Cut the capture at a following label word ("... Hasan Phone: ...")
      // so a labelled phone on the same/next line never joins the name.
      const words = explicit[1].trim().split(/[ \t]+/).filter(Boolean);
      const cutAt = words.findIndex(function (w) { return /^(phone|mobile|number|name|nam|naam)$/i.test(w); });
      const cand = cutAt > -1 ? words.slice(0, cutAt).join(' ') : explicit[1];
      const n = normalizeName(cand);
      if (n && isNameWordListValid(n, false)) return n;
    }
    const im = raw.match(new RegExp("(?:^|[,.;]\\s*)(?:i am|i'?m|im)\\s+(" + wordRe + "(?:\\s+" + wordRe + "){0,2})(?=\\s*[,.;!?]|\\s|$)", 'i'));
    if (im) {
      const candidate = im[1];
      const n = normalizeName(candidate);
      if (n && isNameWordListValid(n, true)) return n;
    }
    // Bare name line: the entire message (or a single standalone line) is 1-4 alphabetic words.
    const trimmed = raw.trim();
    if (new RegExp("^" + wordRe + "(?:\\s+" + wordRe + "){0,3}$").test(trimmed)) {
      const n = normalizeName(trimmed);
      if (n && isNameWordListValid(n, true)) return n;
    }
    // Multi-line message: a standalone 2+ word, digit-free line is the name
    // (e.g. "Rakib Hasan" on its own line above a phone-number line).
    if (raw.indexOf('\n') > -1) {
      const lines = raw.split(/\r?\n/);
      for (const line of lines) {
        const t = line.trim().replace(/[,.;]+$/, '').trim();
        if (!t || /\d/.test(t)) continue;
        const ws = t.split(/[ \t]+/).filter(Boolean);
        if (ws.length < 2 || ws.length > 4) continue;
        if (!new RegExp("^" + wordRe + "(?:[ \\t]+" + wordRe + "){0,3}$").test(t)) continue;
        const n = normalizeName(t);
        if (n && isNameWordListValid(n, true)) return n;
      }
    }
    return '';
  }

  function detectCountry(text) {
    const low = normText(text);
    const from = low.match(/\b(?:from|live in|living in|based in|theke)\s+([a-z\u0980-\u09ff ]{3,25})/);
    if (from) {
      const c = normalizeCountry(from[1]);
      if (c) return c;
    }
    const bn = low.match(/(বাংলাদেশ|ভারত|নেপাল|পাকিস্তান|শ্রীলঙ্কা|ভিয়েতনাম|ফিলিপাইন|চীন|জাপান)/);
    if (bn) return normalizeCountry(bn[1]);
    for (const k of Object.keys(COUNTRIES)) {
      if (new RegExp('\\b' + U.escapeRe(k) + '\\b').test(low)) {
        if ((k === 'korea' || k === 'korean' || k === 'south korea') && !/\bfrom\b|\blive\b|\bam\b|\bi'?m\b/.test(low)) continue;
        if (OTHER_DEST_KEYS.has(k) && !/\bfrom\b|\blive\b|\bliving\b|\bbased\b|\bam\b|\bi'?m\b|\bmoved?\b/.test(low)) continue;
        return COUNTRIES[k];
      }
    }
    for (const k of Object.keys(CITY_COUNTRY)) {
      if (low.indexOf(k) > -1) return CITY_COUNTRY[k];
    }
    return '';
  }

  function detectDob(text) {
    const m = text.match(/(?:dob|d\.o\.b|date of birth|born(?: on)?|জন্ম(?:\s*তারিখ)?|jonmo(?:\s*tarikh)?)\s*[:=]?\s*([0-9০-৯a-z\u0980-\u09ff ,./-]{6,35})/i);
    const probe = m ? m[1] : text;
    return normalizeDob(probe);
  }

  // WhatsApp LIDs hide the real number; only a typed number is usable.
  function detectPhone(text) {
    // Strip WhatsApp hidden-id tokens first: digits inside an @lid id are
    // never a phone number, even if they happen to look like one.
    const raw = String(text || '').replace(/[\w.+-]+@lid\b/gi, ' ');
    // Labelled number first ("Phone : 017...", "mobile: +880...").
    const labelled = raw.match(/(?:phone|mobile|number|whatsapp)\s*[:=]?\s*([+(]?\d[\d\s().-]{6,}\d)/i);
    if (labelled) {
      const v = EG.profile.normalizePhoneValue(labelled[1]);
      if (v) return v;
    }
    // Bangladesh mobile: 01XXXXXXXXX, +8801XXXXXXXXX, 8801XXXXXXXXX
    const bd = raw.match(/(?:\+?88\s?)?0?1[3-9]\d{8}\b/);
    if (bd) {
      const v = EG.profile.normalizePhoneValue(bd[0]);
      if (v) return v;
    }
    // Explicit international number with separators: +82 10 1234 5678
    const intl = raw.match(/\+\d[\d\s().-]{8,15}\d/);
    if (intl) return EG.profile.normalizePhoneValue(intl[0]);
    return '';
  }

  const MONTH_NUM = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
    september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
  };
  const BN_MONTH_NUM = { 'জানুয়ারি': 1, 'ফেব্রুয়ারি': 2, 'মার্চ': 3, 'এপ্রিল': 4, 'মে': 5, 'জুন': 6, 'জুলাই': 7, 'আগস্ট': 8, 'সেপ্টেম্বর': 9, 'অক্টোবর': 10, 'নভেম্বর': 11, 'ডিসেম্বর': 12 };

  function padMonth(n) { return String(n).padStart(2, '0'); }

  function inferIntakeMonth(mon, nowMs) {
    const at = new Date(nowMs === undefined ? nowOf() : nowMs);
    // Business timezone is Asia/Dhaka (UTC+6); the "next" month is local.
    const local = new Date(at.getTime() + 6 * 3600 * 1000);
    const y = local.getUTCFullYear();
    const m = local.getUTCMonth() + 1;
    const year = mon >= m ? y : y + 1;
    return year + '-' + padMonth(mon);
  }

  /**
   * "march intake" carries enough information to act on: the next March.
   * Explicit month+year always wins; a past year is returned as-is and the
   * caller rejects it, which then asks for the year. Months are never inferred
   * from dates of birth, and a bare "may" needs intake context.
   */
  function detectIntakeDetailed(text, nowMs) {
    const s = normalizeDigits(String(text || ''));
    if (!s) return { value: '', inferred: false };
    const direct = s.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
    if (direct) {
      // "2000-05-10" is a date of birth, not an intake: a day component after
      // the month, or a dob cue before it, disqualifies the match.
      const after = s.slice(direct.index + direct[0].length);
      const pre = s.slice(Math.max(0, direct.index - 22), direct.index);
      const isFullDate = /^[-/]\d{1,2}(?!\d)/.test(after);
      const dobCue = /(?:born|dob|d\.o\.b|date of birth|জন্ম)\b[^.]{0,20}$/i.test(pre);
      if (!isFullDate && !dobCue) return { value: direct[1] + '-' + padMonth(direct[2]), inferred: false };
    }
    for (const m of Object.keys(BN_MONTH_NUM)) {
      const hit = s.match(new RegExp(m + '\\s*,?\\s*(20\\d{2})'));
      if (hit) return { value: hit[1] + '-' + padMonth(BN_MONTH_NUM[m]), inferred: false };
    }
    const namedRe = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*,?\s*(20\d{2})\b/gi;
    let named;
    while ((named = namedRe.exec(s)) !== null) {
      // A month that follows a day number (e.g. "12 July" or "12th July") or dob cue is a date of birth, not an intake.
      const before = s.slice(Math.max(0, named.index - 24), named.index);
      if (/\b\d{1,2}(?:st|nd|rd|th)?\s*$/i.test(before) || /(?:born|dob|d\.o\.b|date of birth|জন্ম)\b[^.;\n,]*$/i.test(before)) continue;
      const mon = MONTH_NUM[String(named[1]).toLowerCase()];
      if (mon) return { value: named[2] + '-' + padMonth(mon), inferred: false };
    }
    const yearFirstRe = /\b(20\d{2})\s*,?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi;
    let yearFirst;
    while ((yearFirst = yearFirstRe.exec(s)) !== null) {
      const preYear = s.slice(Math.max(0, yearFirst.index - 18), yearFirst.index);
      if (/(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s*)?$/i.test(preYear)) continue;
      const mon = MONTH_NUM[String(yearFirst[2]).toLowerCase()];
      if (mon) return { value: yearFirst[1] + '-' + padMonth(mon), inferred: false };
    }
    const seasons = s.match(/\b(spring|summer|fall|autumn|winter)\s+(20\d{2})\b/i);
    if (seasons) {
      const map = { spring: 3, summer: 6, fall: 9, autumn: 9, winter: 12 };
      return { value: seasons[2] + '-' + padMonth(map[String(seasons[1]).toLowerCase()]), inferred: false };
    }

    // ---- inference: a month (or season) with no year ----------------------
    const words = s.trim().split(/\s+/).filter(Boolean);
    const intakeCue = /\b(intake|admission|admit|session|start|shuru|bhorti|ভর্তি)\b/i.test(s);
    if (!intakeCue && words.length > 6) return { value: '', inferred: false };
    // A month after "born"/"dob" or after a day number is a date of birth.
    const dobBefore = function (idx) {
      const pre = s.slice(Math.max(0, idx - 22), idx);
      if (/(?:born|dob|date of birth|জন্ম)\b[^.]{0,16}$/i.test(pre)) return true;
      return /\b\d{1,2}(?:st|nd|rd|th)?\s*$/i.test(pre);
    };
    let bnIdx = -1;
    let bnMon = 0;
    for (const m of Object.keys(BN_MONTH_NUM)) {
      const idx = s.indexOf(m);
      if (idx > -1) {
        if (dobBefore(idx)) continue;
        if (BN_MONTH_NUM[m] === 5 && !intakeCue) continue; // "মে" can be a word
        bnIdx = idx; bnMon = BN_MONTH_NUM[m];
        break;
      }
    }
    if (bnIdx > -1) return { value: inferIntakeMonth(bnMon, nowMs), inferred: true };
    let enMon = null;
    const enRe = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t)?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
    let en;
    while ((en = enRe.exec(s)) !== null) {
      const mon = MONTH_NUM[String(en[1]).toLowerCase()];
      if (!mon || dobBefore(en.index)) continue;
      if (mon === 5 && !intakeCue) continue;
      enMon = mon;
      break;
    }
    if (enMon !== null) return { value: inferIntakeMonth(enMon, nowMs), inferred: true };
    const seasonOnly = s.match(/\b(spring|summer|fall|autumn|winter)\b/i);
    if (seasonOnly) {
      const map = { spring: 3, summer: 6, fall: 9, autumn: 9, winter: 12 };
      return { value: inferIntakeMonth(map[String(seasonOnly[1]).toLowerCase()], nowMs), inferred: true };
    }
    return { value: '', inferred: false };
  }

  function detectIntake(text) {
    return detectIntakeDetailed(text, nowOf()).value;
  }

  function detectStopConfirm(text) {
    const low = U.normalizeText(text);
    return /stop asking|don'?t ask (me )?(to confirm|about|again)|no more confirm|quit asking|confirm korte bolben na|abar confirm|bar bar confirm|konfirm korte bolben na/.test(low)
      || /(?:^|\s)(?:আর|বার বার)\s*কনফার্ম/.test(text)
      || /কনফার্ম করতে বলবেন না/.test(text)
      || /stop.*confirm/.test(low);
  }

  function parseText(text) {
    const raw = U.str(text);
    const t = normalizeDigits(raw);
    const low = t.toLowerCase();
    const candidates = [];
    const flags = {
      stop_confirm: detectStopConfirm(t),
      correction_cue: /actually|sorry|i mean|i meant|rather|instead|no wait|not .+ but|bhul|thik kore|make it/.test(low) || /আসলে|মানে|ভুল/.test(t),
      asks_human: HUMAN_WORDS.some(function (w) { return low.indexOf(w) > -1; }),
      greeting: /^(hi|hello|hey|salam|assalam(?:u|o)?(?:\s*alaikum)?|assalamualaikum|good morning|good afternoon|good evening|আসসালামু(?:\s*আলাইকুম)?|সালাম|হ্যালো|হাই)(?:\b|\s|$)/.test(low.trim()),
      short_ack: /^(ok(ay)?|k|hm+|hmm+|yes|yeah|yep|thik|thik ache|ha|hae|আচ্ছা|ঠিক আছে|good|fine|cool|sure|done|alright|👍)[.! ]*$/i.test(t.trim()),
      question: /\?/.test(t) || /\b(how|what|when|where|why|can i|is it|possible|ki|kivabe|kothay|koto|keno|fees?|tuition|visa|deadline|scholarship|accommodation|part[- ]time)\b/.test(low) || /(?:কি|কী|কেন|কিভাবে|কীভাবে|কোথায়|কোথায়|কত|কবে)/.test(raw),
      topic: detectTopic(raw),
      topics: EG.kb ? EG.kb.detectTopics(raw, 2) : (detectTopic(raw) ? [detectTopic(raw)] : [])
    };

    const level = detectTargetLevel(t);
    if (level) candidates.push({ field: 'programme_level', value: level, source: 'user_typed', confidence: 0.95, evidence: t.slice(0, 120) });

    const subject = detectSubject(t);
    if (subject) candidates.push({ field: 'programme_field', value: subject, source: 'user_typed', confidence: 0.8, evidence: t.slice(0, 120) });

    const country = detectCountry(t);
    if (country) candidates.push({ field: 'country', value: country, source: 'user_typed', confidence: 0.9, evidence: t.slice(0, 120) });

    const dob = detectDob(t);
    if (dob) candidates.push({ field: 'dob', value: dob, source: 'user_typed', confidence: 0.9, evidence: t.slice(0, 120) });

    const phone = detectPhone(t);
    if (phone) candidates.push({ field: 'phone', value: phone, source: 'user_typed', confidence: 0.9, evidence: t.slice(0, 120) });

    const intake = detectIntakeDetailed(t);
    if (intake.value) candidates.push({ field: 'intake', value: intake.value, source: intake.inferred ? 'inferred' : 'user_typed', confidence: intake.inferred ? 0.75 : 0.85, evidence: t.slice(0, 120) });

    const name = detectName(t);
    if (name) candidates.push({ field: 'name', value: name, source: 'user_typed', confidence: 0.9, evidence: t.slice(0, 120) });

    const eng = normalizeEnglish(null, t);
    if (eng && eng.ok) candidates.push({ field: 'language', value: eng.value, source: 'user_typed', confidence: 0.85, evidence: t.slice(0, 120) });

    const edu = detectEducation(t);
    for (const key of Object.keys(edu)) {
      candidates.push({ field: key, value: edu[key], source: 'user_typed', confidence: 0.9, evidence: t.slice(0, 120) });
    }

    const lastEdu = detectLastEducation(t);
    if (lastEdu) {
      candidates.push({ field: 'last_education', value: lastEdu, source: 'user_typed', confidence: 0.9, evidence: t.slice(0, 120) });
    } else {
      // The highest completed record is the last completed education.
      const highest = EDU_KEYS.slice().sort(function (a, b) { return EDU_RANK[b] - EDU_RANK[a]; })
        .find(function (k) { return edu[k]; });
      if (highest) candidates.push({ field: 'last_education', value: KEY_TO_LAST_EDU[highest], source: 'inferred', confidence: 0.75, evidence: t.slice(0, 120) });
    }

    return { candidates: candidates, flags: flags };
  }

  function detectTopic(rawOrLow) {
    const s = String(rawOrLow || '');
    if (EG.kb) {
      const kbTopic = EG.kb.detectTopic(s);
      if (kbTopic) return kbTopic;
    }
    const low = s.toLowerCase();
    if (/scholarship|scholarships|waiver|funding|স্কলারশিপ|বৃত্তি/.test(low)) return 'scholarship';
    if (/tuition|fee|fees|cost|expensive|how much|koto taka|khoroch|টিউশন|ফি|খরচ|কত/.test(low)) return 'fees';
    if (/visa|d-2|d2|immigration|ভিসা/.test(low)) return 'visa';
    if (/deadline|last date|apply by|kob theke|kokhon|ডেডলাইন|শেষ তারিখ/.test(low)) return 'deadline';
    if (/part[- ]time|job|work while|earn|পার্ট টাইম|চাকরি/.test(low)) return 'part_time';
    if (/accommodation|hostel|dorm|housing|stay|থাকার|হোস্টেল/.test(low)) return 'accommodation';
    if (/which uni|which university|best uni|suggest.*uni|shortlist|কোন ইউনিভার্সিটি|কোন বিশ্ববিদ্যালয়/.test(low)) return 'university';
    if (/topik|korean language|টপিক|কোরিয়ান ভাষা/.test(low)) return 'korean';
    if (/which intake|when.*(?:start|begin)|kobe start|kon intake|কোন ইনটেক/.test(low)) return 'intake';
    return '';
  }

  // -------------------------------------------------------- extraction mapping
  // Model output is untrusted input. Candidates it produces are tagged
  // `source: 'model'` so they are never stored as user-confirmed facts, and a
  // low-confidence guess is dropped instead of entering eligibility.
  function fromExtraction(extraction, text) {
    const ex = extraction || {};
    const f = ex.fields || {};
    const out = [];
    const add = function (field, value, conf, source) {
      if (value === null || value === undefined || value === '') return;
      out.push({ field: field, value: value, source: source || 'model', confidence: conf === undefined ? 0.9 : conf, evidence: '' });
    };
    const val = function (k) {
      const p = f[k];
      if (p && typeof p === 'object' && Object.prototype.hasOwnProperty.call(p, 'value')) return p.value;
      return p;
    };
    const conf = function (k) {
      const p = f[k];
      return p && typeof p === 'object' ? U.num(p.confidence, 0.8) : 0.8;
    };
    // No confidence floor: a model's own confidence is carried through so the
    // 0.6 gate below is real for every field (name, phone and records included).
    if (val('full_name') !== undefined) add('name', normalizeName(val('full_name')), conf('full_name'));
    if (val('phone') !== undefined) add('phone', EG.profile.normalizePhoneValue(val('phone')), conf('phone'));
    if (val('last_education') !== undefined) add('last_education', normalizeLastEducation(val('last_education')), conf('last_education'));
    if (val('highest_education') !== undefined && val('last_education') === undefined) add('last_education', normalizeLastEducation(val('highest_education')), conf('highest_education'));
    if (val('target_program') !== undefined) add('programme_level', normalizeLevel(val('target_program')), conf('target_program'));
    if (val('programme_field') !== undefined) add('programme_field', normalizeSubject(val('programme_field')), conf('programme_field'));
    if (val('current_country') !== undefined) add('country', normalizeCountry(val('current_country')), conf('current_country'));
    if (val('date_of_birth') !== undefined) add('dob', normalizeDob(val('date_of_birth')), conf('date_of_birth'));
    if (val('target_intake') !== undefined) add('intake', normalizeIntakeValue(val('target_intake')), conf('target_intake'));

    const engParts = {};
    if (val('english_test') !== undefined) engParts.test = U.str(val('english_test'));
    if (val('english_score') !== undefined) engParts.score = val('english_score');
    if (val('english_cefr') !== undefined) { engParts.test = 'CEFR'; engParts.cefr = val('english_cefr'); }
    if (val('english_moi') === true) engParts.test = 'MOI';
    if (Object.keys(engParts).length) {
      const e = normalizeEnglish(engParts, text || '');
      if (e && e.ok) add('language', e.value, Math.max(conf('english_test'), conf('english_score')));
    }

    const dobYear = U.int(String(val('date_of_birth') || '').slice(0, 4), null);
    for (const key of EDU_KEYS) {
      const y = val(key + '_year');
      const g = val(key + '_gpa');
      const sc = val(key + '_scale');
      if (y === undefined && g === undefined) continue;
      const rec = normalizeRecord(key, { year: y, gpa: g, scale: sc }, '');
      if (!rec.ok) continue;
      // A passing year before birth + 15 is impossible: it is usually the DOB
      // year the model confused with a qualification.
      if (dobYear !== null && rec.value.year !== null && rec.value.year < dobYear + 15) continue;
      add(key, rec.value, conf(key + '_gpa'));
    }
    // legacy highest_education + gpa
    if (!Object.keys(f).some(function (k) { return EDU_KEYS.indexOf(k.split('_')[0]) > -1; })) {
      const he = U.normalizeText(val('highest_education'));
      if (he && val('gpa') !== undefined) {
        let key = '';
        if (/hsc|higher secondary|a level|intermediate/.test(he)) key = 'hsc';
        else if (/ssc|secondary|o level|matric/.test(he)) key = 'ssc';
        else if (/bachelor|bsc|bba|undergrad/.test(he)) key = 'bachelor';
        else if (/master|msc|mba/.test(he)) key = 'masters';
        if (key) {
          const rec = normalizeRecord(key, { year: val('graduation_year'), gpa: val('gpa'), scale: val('gpa_scale') }, '');
          if (rec.ok) add(key, rec.value, conf('gpa'));
        }
      }
    }
    return out.filter(function (c) {
      if (c.confidence < 0.6) return false;
      if (c.value === '' || (typeof c.value === 'number' && Number.isNaN(c.value))) return false;
      return true;
    });
  }

  // --------------------------------------------------------------------- apply
  function normalizeCandidate(field, value, text) {
    switch (field) {
      case 'last_education': {
        const v = normalizeLastEducation(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'unknown_last_education' };
      }
      case 'programme_level': {
        const v = normalizeLevel(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'unknown_level' };
      }
      case 'programme_field': {
        const v = normalizeSubject(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'unknown_subject' };
      }
      case 'country': {
        const v = normalizeCountry(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'unknown_country' };
      }
      case 'dob': {
        const v = normalizeDob(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'bad_date' };
      }
      case 'intake': {
        const v = normalizeIntakeValue(value);
        if (!v) return { ok: false, reason: 'unknown_intake' };
        if (v < monthFloor(nowOf())) return { ok: false, reason: 'past_intake' };
        return { ok: true, value: v };
      }
      case 'language': return normalizeEnglish(value, text || '');
      case 'phone': {
        const v = EG.profile.normalizePhoneValue(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'bad_phone' };
      }
      case 'name': {
        const v = normalizeName(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'bad_name' };
      }
      case 'ssc':
      case 'hsc':
      case 'bachelor':
      case 'masters':
      case 'phd':
      case 'diploma':
      case 'other': return normalizeRecord(field, value, text || '');
      default: return { ok: false, reason: 'unknown_field' };
    }
  }

  function mergeValue(field, previous, incoming) {
    if (!previous || typeof previous !== 'object') return incoming;
    if (!incoming || typeof incoming !== 'object') return previous;
    const out = Object.assign({}, previous);
    for (const k of Object.keys(incoming)) {
      const v = incoming[k];
      if (v === null || v === undefined || v === '') continue;
      out[k] = v;
    }
    return out;
  }

  function apply(state, candidates, opts) {
    const s = clone(state || empty());
    const o = opts || {};
    const applied = [];
    const rejected = [];
    const conflicts = [];
    const corrections = [];
    for (const c of candidates || []) {
      const field = c.field;
      if (ASK_ORDER.indexOf(field) < 0) { rejected.push({ field: field, reason: 'unknown_field' }); continue; }
      const norm = normalizeCandidate(field, c.value, o.text);
      if (!norm.ok) { rejected.push({ field: field, reason: norm.reason, value: c.value }); continue; }
      // A qualification year earlier than date-of-birth + 15 is impossible; it
      // is the birth year read as a passing year. Reject it instead of storing.
      if (EDU_KEYS.indexOf(field) > -1 && norm.value && norm.value.year) {
        const dobYear = U.int(String(rawValue(s, 'dob') || '').slice(0, 4), null);
        if (dobYear !== null && norm.value.year < dobYear + 15) {
          rejected.push({ field: field, reason: 'year_before_dob', value: norm.value });
          continue;
        }
      }
      const source = c.source === 'inferred' ? 'inferred' : (c.source === 'model' ? 'model' : 'user_typed');
      const existing = entryOf(s, field);
      const previous = existing ? existing.value : null;
      const previousPresent = previous !== null && previous !== undefined && !(typeof previous === 'object' && !Object.keys(previous).length);
      const mergeable = EDU_KEYS.indexOf(field) > -1 || field === 'language';
      let incoming = norm.value;
      if (mergeable && previousPresent && typeof previous === 'object') incoming = mergeValue(field, previous, incoming);
      const same = previousPresent && JSON.stringify(previous) === JSON.stringify(incoming);
      const complete = isCompleteValue(field, incoming);
      const explicitCorrection = o.correctionCue === true || (o.corrections || []).some(function (x) { return (x && x.field === field) || x === field; });

      if (same) {
        if (source === 'user_typed' && existing && existing.confirmed !== true && complete) {
          existing.confirmed = true;
          applied.push({ field: field, value: incoming, reconfirmed: true });
        }
        continue;
      }

      if (previousPresent) {
        if (mergeable && !isCompleteValue(field, previous)) {
          s.fields[field] = Object.assign({}, existing, {
            value: incoming,
            source: source,
            confirmed: source === 'user_typed' && complete,
            meta: Object.assign({}, existing.meta || {}, { merged: true })
          });
          applied.push({ field: field, value: incoming, merged: true });
          continue;
        }
        // An explicit correction from the model is accepted only when it is
        // confident (the same 0.8 bar the profile extractor uses); typed text
        // always wins. A model value is stored as unconfirmed.
        const modelCorrection = source === 'model' && U.num(c.confidence, 0) >= 0.8;
        if (explicitCorrection && (source === 'user_typed' || modelCorrection)) {
          s.fields[field] = {
            value: incoming,
            source: source,
            confirmed: source === 'user_typed' && complete,
            asked_at: existing.asked_at || 0,
            ask_count: existing.ask_count || 0,
            meta: { corrected: true, previous: previous }
          };
          s.corrections = U.int(s.corrections, 0) + 1;
          applied.push({ field: field, value: incoming, correction: true });
          corrections.push({ field: field, previous: previous, value: incoming });
          continue;
        }
        conflicts.push({ field: field, current: previous, proposed: incoming });
        continue;
      }

      s.fields[field] = {
        value: incoming,
        source: source,
        confirmed: source === 'user_typed' && complete,
        asked_at: existing && existing.asked_at ? existing.asked_at : 0,
        ask_count: existing && existing.ask_count ? existing.ask_count : 0,
        meta: {}
      };
      applied.push({ field: field, value: incoming });
    }
    s.fields = pruneIncomplete(s.fields);
    return { state: s, applied: applied, rejected: rejected, conflicts: conflicts, corrections: corrections };
  }

  // a partially parsed record must stay, but it does not count as answered
  function pruneIncomplete(fields) {
    const out = {};
    for (const k of Object.keys(fields || {})) {
      const e = fields[k];
      if (!e) continue;
      if (e.value === null || e.value === undefined || e.value === '') {
        if (U.int(e.ask_count, 0) > 0 || U.num(e.asked_at, 0) > 0) out[k] = e;
        continue;
      }
      if (typeof e.value === 'object' && !Array.isArray(e.value) && !Object.keys(e.value).length) continue;
      out[k] = e;
    }
    return out;
  }

  // ------------------------------------------------------------- student sync
  function educationForEligibility(state) {
    const lastKey = LAST_EDU_TO_KEY[lastEducationOf(state)];
    if (lastKey && hasValue(state, lastKey)) return { key: lastKey, rec: rawValue(state, lastKey) };
    const level = levelOf(state);
    let key = 'hsc';
    if (level === 'MASTERS') key = 'bachelor';
    if (level === 'PHD') key = 'masters';
    if (level === 'EAP' || level === 'KLP') key = 'hsc';
    const preferred = ['phd', 'masters', 'bachelor', 'hsc', 'ssc', 'diploma', 'other'];
    if (hasValue(state, key)) return { key: key, rec: rawValue(state, key) };
    for (const k of preferred) if (hasValue(state, k)) return { key: k, rec: rawValue(state, k) };
    return null;
  }

  function toStudent(student, state) {
    const s = Object.assign({}, student || {});
    const level = levelOf(state);
    if (level) s.target_program = LEVEL_TO_PROGRAM[level];
    const last = lastEducationOf(state);
    if (last) {
      s.last_education = LAST_EDU_LABEL[last] || last;
      s.education_branch = educationBranch(state);
      s.program_eligibility = eligibilityFor(state);
      s.eligible_programs = JSON.stringify(allowedLevels(state));
    }
    const name = rawValue(state, 'name');
    if (name) s.full_name = name;
    const country = rawValue(state, 'country');
    if (country) { s.current_country = s.current_country || country; }
    const phone = rawValue(state, 'phone');
    if (phone) s.phone = phone;
    const dob = rawValue(state, 'dob');
    if (dob) { s.date_of_birth = dob; s.age = U.ageFromDob(dob, Date.now()); }
    const intake = rawValue(state, 'intake');
    if (intake) s.target_intake = intake;
    const field = rawValue(state, 'programme_field');
    if (field) s.programme_field = field;
    const lang = rawValue(state, 'language');
    if (lang) {
      const map = { NONE: 'none', PLAN: 'plan' };
      s.english_test = map[String(lang.test).toUpperCase()] || (lang.test === 'CEFR' || lang.test === 'MOI' ? 'other' : lang.test);
      s.english_score = (s.english_test === 'none' || s.english_test === 'plan') ? null : (lang.score === undefined ? null : lang.score);
      s.english_cefr = lang.cefr || '';
      s.english_moi = lang.test === 'MOI';
    }
    const edu = educationForEligibility(state);
    if (edu && edu.rec) {
      const label = STUDENT_EDU_LABEL[edu.key] || edu.key;
      s.highest_education = label;
      s.graduation_year = edu.rec.year === undefined ? null : edu.rec.year;
      s.gpa = edu.rec.gpa === undefined ? null : edu.rec.gpa;
      s.gpa_scale = edu.rec.scale === undefined ? null : edu.rec.scale;
      s.gpa_normalized = EG.profile.normalizeGpa(s.gpa, s.gpa_scale).normalized;
      if (edu.rec.year) s.study_gap_years = Math.max(0, new Date(nowOf()).getUTCFullYear() - Number(edu.rec.year));
    }
    for (const key of EDU_KEYS) {
      const rec = rawValue(state, key);
      if (rec && typeof rec === 'object') {
        s[key + '_year'] = rec.year === undefined ? null : rec.year;
        s[key + '_gpa'] = rec.gpa === undefined ? null : rec.gpa;
        s[key + '_scale'] = rec.scale === undefined ? null : rec.scale;
      }
    }
    // A qualification the student has not reached yet must never leak into the
    // CRM as a passing year — e.g. a March 2027 INTAKE year mistaken for a
    // bachelor's year for an HSC-completed applicant. Keep only the levels in
    // the student's ladder; school results (SSC/HSC) are always plausible.
    const ladderFor = {
      SSC: ['ssc'],
      HSC: ['ssc', 'hsc'],
      DIPLOMA: ['ssc', 'hsc', 'diploma'],
      BACHELORS: ['ssc', 'hsc', 'diploma', 'bachelor'],
      MASTERS: ['ssc', 'hsc', 'diploma', 'bachelor', 'masters'],
      PHD: ['ssc', 'hsc', 'diploma', 'bachelor', 'masters', 'phd']
    };
    const allowedEdu = ladderFor[lastEducationOf(state)];
    if (allowedEdu) {
      for (const key of EDU_KEYS) {
        if (allowedEdu.indexOf(key) > -1) continue;
        s[key + '_year'] = null;
        s[key + '_gpa'] = null;
        s[key + '_scale'] = null;
      }
    }
    s.lead_json = JSON.stringify(state || {});
    return s;
  }

  function fromStudent(student) {
    const st = empty(Date.now());
    if (!student) return st;
    const extras = U.parseJsonObject(student.profile_json, {});
    const put = function (field, value, source) {
      if (value === null || value === undefined || value === '') return;
      st.fields[field] = { value: value, source: source || 'user_typed', confirmed: true, asked_at: 0, ask_count: 0, meta: { restored: true } };
    };
    put('name', normalizeName(student.full_name));
    put('last_education', normalizeLastEducation(student.last_education || student.highest_education));
    put('programme_level', PROGRAM_TO_LEVEL[U.str(student.target_program).toUpperCase()] || normalizeLevel(student.target_program));
    put('programme_field', student.programme_field || extras.programme_field || '');
    put('country', normalizeCountry(student.current_country));
    put('dob', normalizeDob(student.date_of_birth));
    put('intake', normalizeIntakeValue(student.target_intake));
    if (student.english_test) {
      put('language', { test: student.english_test === 'none' || student.english_test === 'plan' ? student.english_test : student.english_test, score: U.num(student.english_score, null), cefr: extras.english_cefr || '' });
    }
    for (const key of EDU_KEYS) {
      const y = student[key + '_year'] !== undefined ? student[key + '_year'] : extras[key + '_year'];
      const g = student[key + '_gpa'] !== undefined ? student[key + '_gpa'] : extras[key + '_gpa'];
      const sc = student[key + '_scale'] !== undefined ? student[key + '_scale'] : extras[key + '_scale'];
      const hasY = y !== undefined && y !== null && y !== '';
      const hasG = g !== undefined && g !== null && g !== '';
      if (hasY || hasG) put(key, { year: U.int(y, null), gpa: U.num(g, null), scale: U.num(sc, null) });
    }
    if (!Object.keys(st.fields).some(function (k) { return EDU_KEYS.indexOf(k) > -1; }) && student.gpa !== null && student.gpa !== undefined) {
      const key = educationKeyFromLabel(student.highest_education) || 'hsc';
      put(key, { year: U.int(student.graduation_year, null), gpa: U.num(student.gpa, null), scale: U.num(student.gpa_scale, null) });
    }
    return st;
  }

  function educationKeyFromLabel(label) {
    const s = U.normalizeText(label);
    if (/hsc|higher secondary|a level/.test(s)) return 'hsc';
    if (/ssc|secondary|o level/.test(s)) return 'ssc';
    if (/master/.test(s)) return 'masters';
    if (/bachelor/.test(s)) return 'bachelor';
    return '';
  }

  function load(flags, student) {
    const f = flags || {};
    if (f.lead && typeof f.lead === 'object' && f.lead.fields) {
      const st = clone(f.lead);
      const base = empty(st.first_seen_ms);
      return Object.assign(base, st, { fields: st.fields || {} });
    }
    const rebuilt = fromStudent(student);
    if (Object.keys(rebuilt.fields).length) rebuilt.notes = ['rebuilt_from_student'];
    return rebuilt;
  }

  function save(state) {
    return clone(state);
  }

  // ------------------------------------------------------------------- summary
  function displayValue(state, field) {
    const v = rawValue(state, field);
    if (v === null || v === undefined) return '';
    if (EDU_KEYS.indexOf(field) > -1) {
      const bits = [];
      if (v.year) bits.push(String(v.year));
      if (v.gpa !== null && v.gpa !== undefined) bits.push(String(v.gpa) + (v.scale ? '/' + v.scale : ''));
      return bits.join(' · ');
    }
    if (field === 'language') {
      if (!v.test) return '';
      if (v.test === 'none') return 'No English test yet';
      if (v.test === 'plan') return 'English test planned';
      if (v.test === 'MOI') return 'English medium (MOI)';
      if (v.test === 'CEFR') return 'CEFR ' + (v.cefr || '');
      return v.test + (v.score !== null && v.score !== undefined ? ' ' + v.score : '');
    }
    if (field === 'last_education') return LAST_EDU_LABEL[v] || v;
    if (field === 'programme_level') return LEVEL_LABEL[v] || v;
    if (field === 'intake') {
      const m = String(v).match(/^(\d{4})-(\d{2})$/);
      if (!m) return v;
      const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      return months[Number(m[2]) - 1] + ' ' + m[1];
    }
    if (field === 'dob') return v;
    return String(v);
  }

  function summaryLines(state) {
    const level = levelOf(state);
    const lines = [];
    const last = lastEducationOf(state);
    const lastKey = last ? LAST_EDU_TO_KEY[last] : '';
    if (last) {
      const rec = lastKey ? displayValue(state, lastKey) : '';
      lines.push('Last completed: ' + (LAST_EDU_LABEL[last] || last) + (rec ? ' ' + rec : ''));
    }
    const subject = rawValue(state, 'programme_field');
    if (level) lines.push(LEVEL_LABEL[level] + (subject ? ' in ' + subject : '') + ' · South Korea');
    const eduBits = [];
    const eduLabel = { ssc: 'SSC', hsc: 'HSC', bachelor: 'Bachelor', masters: "Master's", phd: 'PhD', diploma: 'Diploma', other: 'Other' };
    for (const k of ['hsc', 'ssc', 'bachelor', 'masters', 'phd', 'diploma', 'other']) {
      if (k !== lastKey && hasValue(state, k)) eduBits.push(eduLabel[k] + ' ' + displayValue(state, k));
    }
    if (eduBits.length) lines.push(eduBits.join(' · '));
    const elig = eligibilityFor(state);
    if (elig === 'COUNSELOR_REVIEW') lines.push('Path: counselor review');
    else if (elig === 'NOT_ELIGIBLE') lines.push('Path: needs a different programme');
    const lang = displayValue(state, 'language');
    const intake = displayValue(state, 'intake');
    const tail = [lang, intake ? intake + ' intake' : ''].filter(Boolean).join(' · ');
    if (tail) lines.push(tail);
    return lines;
  }

  function parsePendingGroup(text, state, fields, subs) {
    const out = [];
    const subMap = subs || {};
    const eduFields = fields.filter(function (f) { return EDU_KEYS.indexOf(f) > -1; });
    const hasDobParsed = fields.indexOf('dob') > -1 && !!detectDob(text);
    const hasPhoneParsed = fields.indexOf('phone') > -1 && !!detectPhone(text);
    for (const field of fields) {
      // Strip DOB/phone substrings before probing an edu field inside a bundle so
      // "18 May 1999" or "01712345678" never leaks 18 or 1999 into a pending GPA/year.
      let probeText = text;
      if (EDU_KEYS.indexOf(field) > -1 && (hasDobParsed || hasPhoneParsed || fields.indexOf('dob') > -1)) {
        probeText = stripEduNoise(String(text || ''))
          .replace(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(?:19|20)\d{2}\b/gi, ' ')
          .replace(/\b\d{1,2}[\/.-]\d{1,2}[\/.-](?:19|20)\d{2}\b/g, ' ')
          .replace(/(?:\+?88\s?)?0?1[3-9]\d{8}\b/g, ' ');
      }
      const parsed = parsePendingField(probeText, state, field, U.str(subMap[field]));
      for (const c of parsed) {
        if (EDU_KEYS.indexOf(field) > -1 && eduFields.length > 1) {
          const re = field === 'ssc' ? /(?<![a-z0-9\u0980-\u09ff])(?:ssc|secondary|এসএসসি|ম্যাট্রিক)(?![a-z0-9\u0980-\u09ff])/i
            : field === 'hsc' ? /(?<![a-z0-9\u0980-\u09ff])(?:hsc|higher secondary|এইচএসসি|উচ্চ মাধ্যমিক)(?![a-z0-9\u0980-\u09ff])/i
            : field === 'bachelor' ? /(?<![a-z0-9\u0980-\u09ff])(?:bachelor'?s?|bsc|bba|graduat\w*|ব্যাচেলর|স্নাতক)(?![a-z0-9\u0980-\u09ff])/i
            : field === 'masters' ? /(?<![a-z0-9\u0980-\u09ff])(?:master'?s?|msc|mba|মাস্টার্স|স্নাতকোত্তর)(?![a-z0-9\u0980-\u09ff])/i
            : field === 'phd' ? /(?<![a-z0-9\u0980-\u09ff])(?:phd|doctor\w*|পিএইচডি)(?![a-z0-9\u0980-\u09ff])/i
            : field === 'diploma' ? /(?<![a-z0-9\u0980-\u09ff])(?:diploma|polytechnic|ডিপ্লোমা|পলিটেকনিক)(?![a-z0-9\u0980-\u09ff])/i
            : /./i;
          if (!re.test(text)) continue;
        }
        out.push(c);
      }
    }
    return out;
  }

  function parsePending(text, state, pending) {
    const p = pending || {};
    const t = U.str(text).trim();
    if (!t) return [];
    const fields = U.asArray(p.fields, []).map(function (f) { return U.str(f); }).filter(Boolean);
    if (fields.length > 1) return parsePendingGroup(text, state, fields, p.subs);
    const field = U.str(p.field) || (fields.length === 1 ? fields[0] : '');
    if (!field) return [];
    return parsePendingField(text, state, field, U.str(p.sub || (p.subs && p.subs[field])));
  }

  function parsePendingField(text, state, field, sub) {
    const t = normalizeDigits(U.str(text)).trim();
    const out = [];
    const bare = t.match(/^\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*$/);
    const number = bare ? U.num(String(bare[1]).replace(',', '.'), null) : null;
    const existing = rawValue(state, field);
    const rec = existing && typeof existing === 'object' ? existing : {};

    if (EDU_KEYS.indexOf(field) > -1) {
      const otherEdu = EDU_KEYS.some(function (k) {
        if (k === field) return false;
        const re = k === 'ssc' ? /(?<![a-z0-9\u0980-\u09ff])(?:ssc|secondary|এসএসসি|ম্যাট্রিক)(?![a-z0-9\u0980-\u09ff])/i
          : k === 'hsc' ? /(?<![a-z0-9\u0980-\u09ff])(?:hsc|higher secondary|এইচএসসি|উচ্চ মাধ্যমিক)(?![a-z0-9\u0980-\u09ff])/i
          : k === 'bachelor' ? /(?<![a-z0-9\u0980-\u09ff])(?:bachelor'?s?|bsc|bba|ব্যাচেলর|স্নাতক)(?![a-z0-9\u0980-\u09ff])/i
          : k === 'masters' ? /(?<![a-z0-9\u0980-\u09ff])(?:master'?s?|msc|mba|মাস্টার্স|স্নাতকোত্তর)(?![a-z0-9\u0980-\u09ff])/i
          : k === 'phd' ? /(?<![a-z0-9\u0980-\u09ff])(?:phd|doctor\w*|পিএইচডি)(?![a-z0-9\u0980-\u09ff])/i
          : k === 'diploma' ? /(?<![a-z0-9\u0980-\u09ff])(?:diploma|polytechnic|ডিপ্লোমা|পলিটেকনিক)(?![a-z0-9\u0980-\u09ff])/i
          : /\bother\b/i;
        return re.test(t);
      });
      if (otherEdu) return out;
      const pair = parseGpaPair(t);
      const yearMatch = t.match(/\b(19[89]\d|20\d{2})\b/);
      let yearVal = /^(19[89]\d|20\d{2})$/.test(t) ? U.int(t, null) : (yearMatch ? U.int(yearMatch[1], null) : null);
      let usedTwoDigitYear = false;
      if (yearVal === null) {
        const y2 = t.match(/\b(\d{2})\b/);
        if (y2) {
          // "26" -> 2026 with a fixed window, independent of the current year.
          const yr = U.int(y2[1], null);
          if (yr !== null && yr >= 0 && yr <= 35) { yearVal = 2000 + yr; usedTwoDigitYear = true; }
          else if (yr !== null && yr >= 80) { yearVal = 1900 + yr; usedTwoDigitYear = true; }
        }
      }
      let gpaVal = number !== null ? number : (pair ? pair.gpa : null);
      if (gpaVal === null && !sub) {
        let rem = t.replace(/\b(?:19[89]\d|20\d{2})\b/g, ' ');
        if (usedTwoDigitYear) rem = rem.replace(/\b\d{2}\b/, ' ');
        const gMatch = rem.match(/(?:gpa|cgpa|result|grade|জিপিএ|সিজিপিএ|রেজাল্ট)?\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,2})?)(?=\s|$|,)/i);
        if (gMatch) {
          const gNum = U.num(String(gMatch[1]).replace(',', '.'), null);
          if (gNum !== null && gNum <= 100) gpaVal = gNum;
        }
      }
      const scaleVal = pair && pair.scale !== null ? pair.scale : null;
      const scaleMatch = t.match(/(?:out of|of|\/)\s*(\d{1,3})\b/i);
      const scaleOnly = scaleMatch ? U.num(scaleMatch[1], null) : number;
      if (sub === 'gpa' && gpaVal !== null) out.push({ field: field, value: { year: rec.year, gpa: gpaVal, scale: scaleVal || rec.scale || inferScale(gpaVal, field, t) }, source: 'user_typed', confidence: 0.95 });
      else if (sub === 'year' && yearVal !== null) out.push({ field: field, value: { year: yearVal, gpa: rec.gpa !== null && rec.gpa !== undefined ? rec.gpa : gpaVal, scale: rec.scale || scaleVal }, source: 'user_typed', confidence: 0.95 });
      else if (sub === 'scale' && scaleOnly !== null && scaleOnly >= 1 && scaleOnly <= 100) out.push({ field: field, value: { year: rec.year, gpa: rec.gpa, scale: scaleOnly }, source: 'user_typed', confidence: 0.95 });
      else if (!sub && (gpaVal !== null || yearVal !== null)) {
        out.push({ field: field, value: { year: yearVal !== null ? yearVal : rec.year, gpa: gpaVal !== null ? gpaVal : rec.gpa, scale: scaleVal || rec.scale || (gpaVal !== null ? inferScale(gpaVal, field, t) : null) }, source: 'user_typed', confidence: 0.9 });
      }
      return out;
    }
    if (field === 'language') {
      const scoreMatch = t.match(/(\d{1,3}(?:[.,]\d{1,2})?)/);
      const scoreVal = number !== null ? number : (scoreMatch ? U.num(String(scoreMatch[1]).replace(',', '.'), null) : null);
      if (sub === 'score' && scoreVal !== null) out.push({ field: 'language', value: { test: rec.test || 'IELTS', score: scoreVal, cefr: rec.cefr || '' }, source: 'user_typed', confidence: 0.95 });
      else if (sub === 'cefr' && /\b([abc][12])\b/i.test(t)) out.push({ field: 'language', value: { test: 'CEFR', score: null, cefr: t.match(/\b([abc][12])\b/i)[1].toUpperCase() }, source: 'user_typed', confidence: 0.95 });
      else if (!sub && number !== null && (rec.test === 'IELTS' || rec.test === 'TOEFL' || rec.test === 'PTE' || rec.test === 'Duolingo')) out.push({ field: 'language', value: { test: rec.test, score: number, cefr: '' }, source: 'user_typed', confidence: 0.95 });
      return out;
    }
    if (field === 'name') {
      const words = t.split(/\s+/).filter(Boolean);
      if (words.length >= 1 && words.length <= 4 && !/[\d০-৯]/.test(t) && /^[A-Za-z\u0980-\u09ff][A-Za-z\u0980-\u09ff'.-]*(?:\s+[A-Za-z\u0980-\u09ff][A-Za-z\u0980-\u09ff'.-]*)*$/.test(t)) {
        const n = normalizeName(t);
        if (n && isNameWordListValid(n, false)) out.push({ field: 'name', value: n, source: 'user_typed', confidence: 0.9 });
      }
      return out;
    }
    if (field === 'dob') {
      const d = normalizeDob(t);
      if (d) out.push({ field: 'dob', value: d, source: 'user_typed', confidence: 0.95 });
      return out;
    }
    if (field === 'phone') {
      // A date typed as 2003-08-08 must never satisfy the phone question by
      // being stripped to 8 digits. Guard the bare-number fallback.
      const looksLikeDate = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(t.trim())
        || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(t.trim());
      const p = looksLikeDate ? '' : (detectPhone(t) || EG.profile.normalizePhoneValue(t));
      if (p) out.push({ field: 'phone', value: p, source: 'user_typed', confidence: 0.95 });
      return out;
    }
    if (field === 'intake') {
      const d = detectIntakeDetailed(t);
      if (d.value) out.push({ field: 'intake', value: d.value, source: d.inferred ? 'inferred' : 'user_typed', confidence: d.inferred ? 0.8 : 0.9 });
      return out;
    }
    if (field === 'country') {
      const c = normalizeCountry(t);
      if (c) out.push({ field: 'country', value: c, source: 'user_typed', confidence: 0.9 });
      return out;
    }
    if (field === 'programme_field') {
      if (t.length > 32 || /[?]/.test(t) || /\b(tell|which|what|who|where|how|choose|suggest|skip|just)\b/i.test(t)) return out;
      const s = normalizeSubject(t);
      if (s && t.split(/\s+/).length <= 5) out.push({ field: 'programme_field', value: s, source: 'user_typed', confidence: 0.85 });
      return out;
    }
    if (field === 'last_education') {
      const looksEdu = /ssc|hsc|secondary|bachelor|master|phd|doctor|diploma|polytechnic|graduat|honours|honors|ব্যাচেলর|মাস্টার্স|পিএইচডি|ডিপ্লোমা|\bother\b/i.test(t);
      if (looksEdu && isLastEducationAnswer(t)) {
        const v = detectLastEducation(t) || normalizeLastEducation(t);
        if (v) out.push({ field: 'last_education', value: v, source: 'user_typed', confidence: 0.95 });
      }
      return out;
    }
    if (field === 'programme_level') {
      const l = normalizeLevel(t);
      if (l) out.push({ field: 'programme_level', value: l, source: 'user_typed', confidence: 0.95 });
      return out;
    }
    return out;
  }

  EG.leadstate = {
    LEVELS, LEVEL_LABEL, LEVEL_TO_PROGRAM, PROGRAM_TO_LEVEL, ASK_ORDER, REQUIRED, FIELD_LABELS, EDU_KEYS,
    LAST_EDU, LAST_EDU_LABEL, LAST_EDU_TO_KEY, KEY_TO_LAST_EDU, EDU_RANK, STUDENT_EDU_LABEL,
    BRANCH, PROMPT_ORDER, PROMPT_LABEL,
    empty, clone, entryOf, rawValue, hasValue, levelOf, lastEducationOf, branchInfo,
    educationBranch, allowedLevels, eligibilityFor,
    requiredFor, requiredForState, askOrderFor, askOrderForState,
    missing, isComplete, partialSub, nextPrompt, promptOf, nextQuestion,
    markAsked, markThanks, disableConfirmations, markSummary,
    normalizeLevel, normalizeLastEducation, normalizeSubject, normalizeCountry, normalizeRecord, normalizeEnglish,
    detectIntakeDetailed,
    normalizeIntakeValue, normalizeDob, normalizeName, parseGpaPair, inferScale,
    parseText, fromExtraction, apply, normalizeCandidate, detectTopic, parsePending,
    detectEducation, detectLastEducation, isLastEducationAnswer,
    toStudent, fromStudent, load, save, summaryLines, displayValue, educationForEligibility,
    EG_ASK_SAME_FIELD_MAX
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.leadstate;
})(typeof globalThis !== 'undefined' ? globalThis : this);

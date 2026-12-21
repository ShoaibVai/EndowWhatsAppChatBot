// ============================================================================
//  Student profile: field schema, normalisation, merge rules, completeness.
//  All business policy lives here, never in a prompt or a workflow node.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const PROGRAMS = ['EAP', 'KLP', 'BACHELOR', 'MASTER', 'PHD'];

  // The bot now collects a small, fixed intake regardless of programme:
  // name, date of birth, last completed education + result, language
  // proficiency and (for LID chats) a phone number. `program` no longer
  // changes what is required.
  const CORE_REQUIRED = [
    'full_name', 'date_of_birth', 'highest_education', 'graduation_year',
    'gpa', 'gpa_scale', 'english_test', 'english_score'
  ];
  const PROGRAM_FIELDS = {
    EAP: { required: CORE_REQUIRED, optional: ['phone', 'email', 'city'] },
    KLP: { required: CORE_REQUIRED, optional: ['phone', 'email', 'city'] },
    BACHELOR: { required: CORE_REQUIRED, optional: ['phone', 'email', 'city', 'backlogs'] },
    MASTER: { required: CORE_REQUIRED, optional: ['phone', 'email', 'city', 'backlogs', 'work_years'] },
    PHD: { required: CORE_REQUIRED, optional: ['phone', 'email', 'city', 'publications', 'work_years'] }
  };

  const PRIORITY = [
    'full_name', 'date_of_birth', 'highest_education', 'graduation_year', 'gpa',
    'gpa_scale', 'english_test', 'english_score', 'phone', 'email', 'city',
    'preferred_name', 'korean_level', 'backlogs', 'research_area', 'work_years',
    'portfolio_url', 'publications', 'budget_usd', 'sponsor', 'passport_status'
  ];

  function def(key, type, extra) {
    return Object.assign({ key: key, type: type, priority: PRIORITY.indexOf(key) }, extra || {});
  }

  const FIELD_DEFS = {
    student_id: def('student_id', 'string', { sensitive: false }),
    wa_chat_id: def('wa_chat_id', 'string'),
    full_name: def('full_name', 'string', { label: 'full name', max: 80 }),
    preferred_name: def('preferred_name', 'string', { label: 'preferred name', max: 40, optional: true }),
    date_of_birth: def('date_of_birth', 'date', { label: 'date of birth' }),
    current_country: def('current_country', 'string', { label: 'current country', optional: true }),
    city: def('city', 'string', { label: 'city', optional: true }),
    phone: def('phone', 'string', { label: 'phone number', sensitive: true, optional: true }),
    email: def('email', 'string', { label: 'email', sensitive: true, optional: true }),
    highest_education: def('highest_education', 'string', { label: 'highest education' }),
    graduation_year: def('graduation_year', 'number', { label: 'graduation year', min: 1950, max: 2100 }),
    gpa: def('gpa', 'number', { label: 'GPA', min: 0, max: 100 }),
    gpa_scale: def('gpa_scale', 'number', { label: 'GPA scale', min: 1, max: 100 }),
    gpa_normalized: def('gpa_normalized', 'number', { label: 'GPA (4.0 scale)' }),
    backlogs: def('backlogs', 'number', { label: 'backlogs', min: 0, max: 60, optional: true }),
    english_test: def('english_test', 'string', { label: 'English test', enum: ['IELTS', 'TOEFL', 'PTE', 'Duolingo', 'Cambridge', 'none', 'plan', 'other'] }),
    english_score: def('english_score', 'number', { label: 'English score', min: 0, max: 160 }),
    korean_test: def('korean_test', 'string', { label: 'Korean test', enum: ['TOPIK', 'none', 'plan', 'other'] }),
    korean_level: def('korean_level', 'string', { label: 'Korean level' }),
    target_program: def('target_program', 'string', { label: 'program', enum: PROGRAMS }),
    target_intake: def('target_intake', 'string', { label: 'intake' }),
    target_universities: def('target_universities', 'array', { label: 'target universities', optional: true }),
    budget_usd: def('budget_usd', 'number', { label: 'budget (USD)', min: 0, optional: true }),
    sponsor: def('sponsor', 'string', { label: 'sponsor', optional: true }),
    passport_status: def('passport_status', 'string', { label: 'passport status', optional: true }),
    documents_status: def('documents_status', 'object', { label: 'documents', optional: true }),
    work_years: def('work_years', 'number', { label: 'years of work experience', min: 0, max: 50, optional: true }),
    research_area: def('research_area', 'string', { label: 'research area', optional: true }),
    publications: def('publications', 'number', { label: 'publications', min: 0, max: 200, optional: true }),
    portfolio_url: def('portfolio_url', 'string', { label: 'portfolio link', optional: true }),
    interview_ready: def('interview_ready', 'boolean', { label: 'interview readiness', optional: true }),
    profile_json: def('profile_json', 'string'),
    completeness: def('completeness', 'number'),
    eligibility_status: def('eligibility_status', 'string'),
    eligibility_json: def('eligibility_json', 'string'),
    assigned_counselor_id: def('assigned_counselor_id', 'string'),
    assignment_status: def('assignment_status', 'string'),
    created_at: def('created_at', 'string'),
    updated_at: def('updated_at', 'string'),
    version: def('version', 'number')
  };

  const EDU_LEVELS = ['ssc', 'hsc', 'bachelor', 'masters', 'phd', 'diploma', 'other'];
  const EDU_COLUMNS = [];
  for (const k of EDU_LEVELS) EDU_COLUMNS.push(k + '_year', k + '_gpa', k + '_scale');

  const COLUMNS = [
    'student_id', 'wa_chat_id', 'full_name', 'preferred_name', 'date_of_birth',
    'current_country', 'city', 'phone', 'email', 'highest_education',
    'last_education', 'education_branch', 'program_eligibility', 'eligible_programs',
    'programme_field', 'study_gap_years',
    'graduation_year', 'gpa', 'gpa_scale', 'gpa_normalized'
  ].concat(EDU_COLUMNS).concat([
    'backlogs', 'english_test',
    'english_score', 'korean_test', 'korean_level', 'target_program', 'target_intake',
    'target_universities', 'budget_usd', 'sponsor', 'passport_status', 'documents_status',
    'profile_json', 'completeness', 'eligibility_status', 'eligibility_json',
    'assigned_counselor_id', 'assignment_status', 'created_at', 'updated_at', 'version'
  ]);

  function defaultStudent(chatId, now) {
    const t = now === undefined ? Date.now() : now;
    const out = {
      student_id: String(chatId || ''),
      wa_chat_id: String(chatId || ''),
      full_name: '',
      preferred_name: '',
      date_of_birth: '',
      current_country: '',
      city: '',
      phone: '',
      email: '',
      highest_education: '',
      last_education: '',
      education_branch: '',
      program_eligibility: '',
      eligible_programs: '',
      programme_field: '',
      study_gap_years: null,
      graduation_year: null,
      gpa: null,
      gpa_scale: null,
      gpa_normalized: null,
      backlogs: null,
      english_test: '',
      english_score: null,
      korean_test: '',
      korean_level: '',
      target_program: '',
      target_intake: '',
      target_universities: [],
      budget_usd: null,
      sponsor: '',
      passport_status: '',
      documents_status: {},
      completeness: 0,
      eligibility_status: '',
      eligibility_json: '',
      assigned_counselor_id: '',
      assignment_status: '',
      created_at: U.iso(t),
      updated_at: U.iso(t),
      version: 0
    };
    for (const k of EDU_LEVELS) {
      out[k + '_year'] = null;
      out[k + '_gpa'] = null;
      out[k + '_scale'] = null;
    }
    return out;
  }

  function deserializeStudent(row) {
    const out = defaultStudent(row && (row.student_id || row.wa_chat_id), Date.now());
    if (!row) return out;
    const extras = U.parseJsonObject(row.profile_json, {});
    Object.assign(out, extras);
    for (const k of COLUMNS) {
      if (row[k] !== undefined && row[k] !== null && row[k] !== '') out[k] = row[k];
    }
    out.student_id = U.str(row.student_id || row.wa_chat_id || out.student_id);
    out.wa_chat_id = U.str(row.wa_chat_id || out.student_id);
    out.target_universities = U.asArray(row.target_universities, []);
    out.documents_status = U.parseJsonObject(row.documents_status, {});
    for (const k of ['age', 'graduation_year', 'gpa', 'gpa_scale', 'gpa_normalized', 'study_gap_years', 'backlogs', 'english_score', 'budget_usd', 'completeness', 'version', 'work_years', 'publications']) {
      if (out[k] !== null && out[k] !== '') out[k] = U.num(out[k], null);
    }
    for (const k of EDU_LEVELS) {
      for (const suffix of ['year', 'gpa', 'scale']) {
        const key = k + '_' + suffix;
        if (out[key] !== null && out[key] !== '') out[key] = U.num(out[key], null);
      }
    }
    out.gpa_normalized = out.gpa_normalized || normalizeGpa(out.gpa, out.gpa_scale).normalized;
    if (!out.age && out.date_of_birth) out.age = U.ageFromDob(out.date_of_birth, Date.now());
    return out;
  }

  function serializeStudent(student) {
    const s = Object.assign({}, student);
    const out = {};
    for (const k of COLUMNS) out[k] = s[k];
    out.student_id = U.str(s.student_id);
    out.wa_chat_id = U.str(s.wa_chat_id || s.student_id);
    out.target_universities = JSON.stringify(U.asArray(s.target_universities, []));
    out.documents_status = JSON.stringify(U.parseJsonObject(s.documents_status, {}));
    out.eligibility_json = typeof s.eligibility_json === 'string' ? s.eligibility_json : JSON.stringify(s.eligibility_json || {});
    out.eligible_programs = typeof s.eligible_programs === 'string'
      ? s.eligible_programs
      : JSON.stringify(s.eligible_programs || []);
    const extras = {};
    for (const k of Object.keys(s)) {
      if (!COLUMNS.includes(k) && k.indexOf('_') !== 0) extras[k] = s[k];
    }
    out.profile_json = JSON.stringify(extras);
    out.graduation_year = U.int(s.graduation_year, null);
    out.gpa = U.num(s.gpa, null);
    out.gpa_scale = U.num(s.gpa_scale, null);
    out.gpa_normalized = U.num(s.gpa_normalized, null);
    out.study_gap_years = U.int(s.study_gap_years, null);
    for (const k of EDU_LEVELS) {
      out[k + '_year'] = U.int(s[k + '_year'], null);
      out[k + '_gpa'] = U.num(s[k + '_gpa'], null);
      out[k + '_scale'] = U.num(s[k + '_scale'], null);
    }
    out.backlogs = U.int(s.backlogs, null);
    out.english_score = U.num(s.english_score, null);
    out.budget_usd = U.num(s.budget_usd, null);
    out.completeness = U.int(s.completeness, 0);
    out.version = U.int(s.version, 0);
    out.updated_at = U.iso();
    out.created_at = s.created_at || U.iso();
    for (const k of COLUMNS) {
      if (out[k] === undefined) out[k] = (typeof s[k] === 'number') ? null : '';
    }
    return out;
  }

  function normalizeCountry(v) {
    const s = U.normalizeText(v);
    if (!s) return '';
    const map = {
      bd: 'Bangladesh', bangladesh: 'Bangladesh', ban: 'Bangladesh',
      ind: 'India', india: 'India', in: 'India',
      nep: 'Nepal', nepal: 'Nepal',
      sl: 'Sri Lanka', 'sri lanka': 'Sri Lanka', lanka: 'Sri Lanka',
      pak: 'Pakistan', pakistan: 'Pakistan',
      korea: 'South Korea', 'south korea': 'South Korea', sk: 'South Korea', 'republic of korea': 'South Korea',
      ph: 'Philippines', philippines: 'Philippines',
      vn: 'Vietnam', vietnam: 'Vietnam',
      my: 'Malaysia', malaysia: 'Malaysia',
      cn: 'China', china: 'China',
      jp: 'Japan', japan: 'Japan',
      np: 'Nepal'
    };
    return map[s] || U.str(v);
  }

  function normalizeDob(v) {
    let s = U.str(v);
    if (!s) return '';
    const bnDigits = '০১২৩৪৫৬৭৮৯';
    s = s.replace(/[০-৯]/g, function (d) { return String(bnDigits.indexOf(d)); });
    const bnMonths = {
      'জানুয়ারি': 'january', 'জানুয়ারি': 'january',
      'ফেব্রুয়ারি': 'february', 'ফেব্রুয়ারি': 'february',
      'মার্চ': 'march',
      'এপ্রিল': 'april',
      'মে': 'may',
      'জুন': 'june',
      'জুলাই': 'july',
      'আগস্ট': 'august', 'অগাস্ট': 'august',
      'সেপ্টেম্বর': 'september',
      'অক্টোবর': 'october',
      'নভেম্বর': 'november',
      'ডিসেম্বর': 'december'
    };
    for (const k of Object.keys(bnMonths)) {
      if (s.indexOf(k) > -1) s = s.split(k).join(bnMonths[k]);
    }
    // Strip ordinal suffixes (12th, 1st, 2nd, 3rd) so "12th July 2005" works.
    s = s.replace(/\b(\d+)(st|nd|rd|th)\b/gi, '$1');
    const iso = s.match(/\b(19\d{2}|20\d{2})-(\d{1,2})-(\d{1,2})\b/);
    if (iso) {
      const y = Number(iso[1]); const m = Number(iso[2]); const d = Number(iso[3]);
      if (m < 1 || m > 12 || d < 1 || d > 31) return '';
      return padDate(y, m, d);
    }
    const dmy = s.match(/\b(\d{1,2})[\/.\s-](\d{1,2})[\/.\s-](19\d{2}|20\d{2})\b/);
    if (dmy) {
      const y = Number(dmy[3]); const m = Number(dmy[2]); const d = Number(dmy[1]);
      if (m < 1 || m > 12 || d < 1 || d > 31) return '';
      return padDate(y, m, d);
    }
    const months = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
    const named = s.match(/\b(\d{1,2})\s+([a-z]+)\s+(19\d{2}|20\d{2})\b/i) || s.match(/\b([a-z]+)\s+(\d{1,2}),?\s+(19\d{2}|20\d{2})\b/i);
    if (named) {
      const day = /^\d+$/.test(named[1]) ? Number(named[1]) : Number(named[2]);
      const mon = /^\d+$/.test(named[1]) ? named[2] : named[1];
      const mo = months[String(mon).toLowerCase()];
      if (mo) return padDate(Number(named[3]), mo, day);
    }
    return '';
  }

  function padDate(y, m, d) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return '';
    return dt.toISOString().slice(0, 10);
  }

  // Names are the one field a user can mistype into a country or a greeting.
  // Keeping one implementation here means profile storage and lead-state
  // extraction accept exactly the same strings.
  const NAME_COUNTRY = /^(bangladesh|bangladeshi|india|indian|nepal|nepali|nepalese|pakistan|pakistani|sri lanka|sri lankan|vietnam|vietnamese|philippines|filipino|malaysia|malaysian|china|chinese|japan|japanese|korea|korean|south korea|myanmar|thailand|indonesia)$/i;

  function normalizeName(v) {
    let s = U.str(v).replace(/[\u0000-\u001f]/g, '').replace(/[\u{1F300}-\u{1FAFF}]/gu, '').replace(/\s+/g, ' ').trim();
    // Dense messages glue the next fact onto the name ("Rashid Khan. Bachelor
    // 2024..."). Cut at the sentence/comma boundary when a field word follows;
    // "Md. Rahim" keeps its period because "Rahim" is not a field word.
    const cut = /\s*(?:[.;:।]\s+|,\s*)(?=(?:bachelor|bsc|b\.?sc|hsc|ssc|master|msc|phd|diploma|cgpa|gpa|ielts|toefl|pte|duolingo|completed|passed|studied|graduated|born|intake|dob|date of birth|jonmo|জন্ম|আইইএলটিএস|এইচএসসি|এসএসসি|ব্যাচেলর|মাস্টার্স|i\s+(?:am|have|completed|did))\b|(?:জন্ম|আইইএলটিএস|এইচএসসি|এসএসসি))/i;
    s = s.split(cut)[0].replace(/[.,;:!?]+$/, '').trim();
    if (s.length < 2 || s.length > 60) return '';
    if (/[?]/.test(s)) return '';
    if (/\b(what|how|why|when|where|which|who|ki|kivabe|keno|kothay)\b/i.test(s)) return '';
    if (/^\d+$/.test(s)) return '';
    if (NAME_COUNTRY.test(s)) return '';
    if (/^(yes|no|ok|okay|hi|hello|hey|sure|thanks|thank you|assalam.*|salam.*|walaikum.*|waalaikum.*|namaste|namaskar|adab|shubho)$/i.test(s)) return '';
    return s;
  }

  function normalizeEducation(v) {
    const s = U.normalizeText(v);
    if (!s) return '';
    if (/\b(phd|doctorate|doctoral)\b/.test(s)) return 'PhD';
    if (/\b(master|masters|msc|mba|ma|postgrad|post-graduate)\b/.test(s)) return 'Master';
    if (/\b(bachelor|bachelors|undergrad|ba|bsc|bba|honours|honors)\b/.test(s)) return 'Bachelor';
    if (/\b(hsc|higher secondary|a[- ]?level|alevel|intermediate)\b/.test(s)) return 'HSC';
    if (/\b(ssc|secondary|o[- ]?level|olevel|matric)\b/.test(s)) return 'SSC';
    if (/\b(diploma|polytechnic)\b/.test(s)) return 'Diploma';
    return U.str(v);
  }

  function normalizeEnglishTest(v) {
    const s = U.normalizeText(v);
    if (!s) return '';
    // "ielts nai", "test dei nai", "ইংরেজি দিইনি" — the negation wins over the
    // test name the model echoed from the pending question.
    if (/(ielts|toefl|pte|duolingo|english|test|আইইএলটিএস|টোফেল|ইংরেজি|টেস্ট)[\s\S]{0,24}?(\bno\b|\bnot\b|\bnever\b|\bnone\b|\bnai\b|\bnei\b|\bna\b|নাই|নেই|দিইনি|দেননি)/.test(s)
      || /(\bno\b|\bnot\b|\bnever\b|\bnone\b|\bnai\b|\bnei\b|নাই|নেই)[\s\S]{0,24}?(ielts|toefl|pte|duolingo|english|test|আইইএলটিএস|টোফেল|ইংরেজি|টেস্ট)/.test(s)) return 'none';
    if (/ielts/.test(s)) return 'IELTS';
    if (/toefl/.test(s)) return 'TOEFL';
    if (/\bpte\b/.test(s)) return 'PTE';
    if (/duolingo|\bdet\b/.test(s)) return 'Duolingo';
    if (/cambridge|fce|cae|cpe/.test(s)) return 'Cambridge';
    if (/\bnone\b|not taken|no test|haven'?t/.test(s)) return 'none';
    if (/plan|will take|prepare|prep|hobe|dibo/.test(s)) return 'plan';
    return U.str(v);
  }

  function normalizeKoreanLevel(v) {
    const s = U.normalizeText(v);
    if (!s) return '';
    const topik = s.match(/(?:topik|level|grade|lvl)?\s*([1-6])\s*(?:급|level|geup)?/);
    if (/topik/.test(s) && topik) return 'TOPIK ' + topik[1];
    if (/^\s*[1-6]\s*$/.test(s)) return 'TOPIK ' + s.trim();
    if (/beginner|basic|shuru/.test(s)) return 'Beginner';
    if (/intermediate|moderate|majhari/.test(s)) return 'Intermediate';
    if (/advanced|expert|valo/.test(s)) return 'Advanced';
    return U.str(v);
  }

  function topikNumber(v) {
    const m = U.normalizeText(v).match(/([1-6])/);
    return m ? Number(m[1]) : null;
  }

  function normalizeGpa(gpa, scale) {
    const g = U.num(gpa, null);
    let s = U.num(scale, null);
    if (g === null) return { normalized: null, gpa: null, scale: s, valid: false, needsScale: false };
    if (s === null) {
      if (g > 4 && g <= 5) return { normalized: null, gpa: g, scale: null, valid: true, needsScale: true };
      if (g > 5 && g <= 100) return { normalized: null, gpa: g, scale: null, valid: true, needsScale: true };
      return { normalized: null, gpa: g, scale: null, valid: true, needsScale: true };
    }
    if (s <= 0) return { normalized: null, gpa: g, scale: s, valid: false, needsScale: false };
    if (g < 0 || g > s) return { normalized: null, gpa: g, scale: s, valid: false, needsScale: false };
    const normalized = Math.round((g / s) * 4 * 100) / 100;
    return { normalized: U.clamp(normalized, 0, 4), gpa: g, scale: s, valid: true, needsScale: false };
  }

  // WhatsApp LID addressing hides the real number ("212296123023556@lid").
  // A typed number is the only reliable phone; normalize it to E.164.
  function normalizePhoneValue(v, defaultCountry) {
    const cc = U.digits(defaultCountry || '880') || '880';
    let n = U.digits(v);
    if (!n) return '';
    if (n.slice(0, 2) === '00') n = n.slice(2);
    // Only the local 0-prefixed form is expanded to the default country.
    // A bare 10-digit number beginning with 1 is treated as international
    // (+1 …), not silently rewritten to a Bangladeshi number.
    if (n.charAt(0) === '0' && n.length >= 9 && n.length <= 11) n = cc + n.slice(1);
    if (n.length < 8 || n.length > 15) return '';
    return '+' + n;
  }

  function validateField(key, value, student) {
    const d = FIELD_DEFS[key] || {};
    if (U.isBlank(value)) return { ok: false, reason: 'empty' };
    switch (key) {
      case 'full_name': {
        const s = U.str(value).replace(/[\u0000-\u001f]/g, '').replace(/[\u{1F300}-\u{1FAFF}]/gu, '').trim();
        if (s.length < 2 || s.length > 80) return { ok: false, reason: 'name_length' };
        if (s.indexOf('?') > -1 || /\b(what|how|why|when|where|ki|kivabe|keno)\b/i.test(s)) return { ok: false, reason: 'looks_like_question' };
        return { ok: true, value: s };
      }
      case 'current_country':
        return { ok: true, value: normalizeCountry(value) };
      case 'highest_education':
        return { ok: true, value: normalizeEducation(value) };
      case 'graduation_year': {
        const n = U.int(value, null);
        const max = new Date().getUTCFullYear() + 5;
        if (n === null || n < 1950 || n > max) return { ok: false, reason: 'year_range' };
        return { ok: true, value: n };
      }
      case 'gpa': {
        const n = U.num(value, null);
        if (n === null || n < 0 || n > 100) return { ok: false, reason: 'gpa_range' };
        return { ok: true, value: n };
      }
      case 'gpa_scale': {
        const n = U.num(value, null);
        if (n === null || n < 1 || n > 100) return { ok: false, reason: 'scale_range' };
        return { ok: true, value: n };
      }
      case 'english_test':
        return { ok: true, value: normalizeEnglishTest(value) };
      case 'phone': {
        const v = normalizePhoneValue(value);
        return v ? { ok: true, value: v } : { ok: false, reason: 'bad_phone' };
      }
      case 'english_score': {
        const n = U.num(value, null);
        if (n === null) return { ok: false, reason: 'not_number' };
        const test = U.normalizeText(student && student.english_test);
        const ranges = { ielts: [0, 9], toefl: [0, 120], pte: [0, 90], duolingo: [0, 160], cambridge: [0, 230] };
        const r = ranges[test];
        if (r && (n < r[0] || n > r[1])) return { ok: false, reason: 'score_out_of_range' };
        if (!r && (n < 0 || n > 160)) return { ok: false, reason: 'score_out_of_range' };
        return { ok: true, value: n };
      }
      case 'korean_level':
        return { ok: true, value: normalizeKoreanLevel(value) };
      case 'korean_test': {
        const s = U.normalizeText(value);
        if (/topik/.test(s)) return { ok: true, value: 'TOPIK' };
        if (/none|not taken|no/.test(s)) return { ok: true, value: 'none' };
        if (/plan|prepare/.test(s)) return { ok: true, value: 'plan' };
        return { ok: true, value: U.str(value) };
      }
      case 'target_program': {
        const p = detectProgram(value);
        return p ? { ok: true, value: p } : { ok: false, reason: 'unknown_program' };
      }
      case 'target_intake': {
        const i = detectIntake(value);
        return i ? { ok: true, value: i } : { ok: false, reason: 'unknown_intake' };
      }
      case 'date_of_birth': {
        const s = U.str(value);
        const dt = new Date(s);
        if (Number.isNaN(dt.getTime())) return { ok: false, reason: 'bad_date' };
        const age = U.ageFromDob(s, Date.now());
        if (age === null || age < 10 || age > 80) return { ok: false, reason: 'age_range' };
        return { ok: true, value: dt.toISOString().slice(0, 10) };
      }
      case 'age': {
        const n = U.int(value, null);
        if (n === null || n < 10 || n > 80) return { ok: false, reason: 'age_range' };
        return { ok: true, value: n };
      }
      case 'backlogs': {
        const n = U.int(value, null);
        if (n === null || n < 0 || n > 60) return { ok: false, reason: 'backlogs_range' };
        return { ok: true, value: n };
      }
      case 'work_years': {
        const n = U.num(value, null);
        if (n === null || n < 0 || n > 50) return { ok: false, reason: 'work_range' };
        return { ok: true, value: n };
      }
      case 'publications': {
        const n = U.int(value, null);
        if (n === null || n < 0 || n > 200) return { ok: false, reason: 'publications_range' };
        return { ok: true, value: n };
      }
      case 'budget_usd': {
        const n = U.num(value, null);
        if (n === null || n < 0) return { ok: false, reason: 'budget_range' };
        return { ok: true, value: n };
      }
      case 'email': {
        const s = U.str(value);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return { ok: false, reason: 'email_format' };
        return { ok: true, value: s.toLowerCase() };
      }
      case 'target_universities': {
        const arr = U.asArray(value, []).map((x) => U.str(x)).filter(Boolean).slice(0, 10);
        return { ok: arr.length > 0, value: arr };
      }
      case 'documents_status': {
        const obj = typeof value === 'object' && !Array.isArray(value) ? value : U.parseJsonObject(value, {});
        return { ok: Object.keys(obj).length > 0, value: obj };
      }
      case 'passport_status':
      case 'sponsor':
      case 'research_area':
      case 'portfolio_url':
      case 'korean_test':
        return { ok: true, value: U.str(value) };
      default: {
        if (d.type === 'number') {
          const n = U.num(value, null);
          return n === null ? { ok: false, reason: 'not_number' } : { ok: true, value: n };
        }
        if (d.type === 'boolean') return { ok: true, value: U.bool(value, false) };
        return { ok: true, value: U.str(value) };
      }
    }
  }

  function detectProgram(text) {
    const s = U.normalizeText(text);
    if (!s) return '';
    if (/\bphd\b|doctorate|doctoral|doctor of philosophy/.test(s)) return 'PHD';
    if (/\bklp\b|korean language|topik|korean course|korean study/.test(s)) return 'KLP';
    if (/\beap\b|english for academic|academic english|english language program/.test(s)) return 'EAP';
    if (/\bmaster|masters|msc|mba|postgrad|post-graduate|\bma\b/.test(s)) return 'MASTER';
    if (/\bbachelor|bachelors|undergrad|\bba\b|\bbsc\b|\bbba\b|honours|honors/.test(s)) return 'BACHELOR';
    return '';
  }

  function detectIntake(text) {
    const s = U.normalizeText(text);
    if (!s) return '';
    const direct = s.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
    if (direct) return direct[1] + '-' + String(direct[2]).padStart(2, '0');
    const monthNames = {
      jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
      may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
      september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
    };
    const year = (s.match(/\b(20\d{2})\b/) || [])[1];
    if (year) {
      for (const k of Object.keys(monthNames)) {
        if (new RegExp('\\b' + k + '\\b').test(s)) return year + '-' + String(monthNames[k]).padStart(2, '0');
      }
      if (/\bspring\b/.test(s)) return year + '-03';
      if (/\bsummer\b/.test(s)) return year + '-06';
      if (/\bfall|autumn\b/.test(s)) return year + '-09';
      if (/\bwinter\b/.test(s)) return year + '-12';
    }
    return '';
  }

  // Romanised Bangla ("Banglish") words that are unambiguous: pronouns, question
  // words, particles and religious openings. One of these is enough to switch
  // the whole conversation, because a Bangladeshi student writing "amar nam
  // Rafi" or "korea te porar iccha" must not be answered in English.
  const BANGLISH_STRONG = [
    'ami', 'amar', 'amra', 'amader', 'apni', 'apnar', 'apnader', 'tumi', 'tomar', 'tui', 'tor',
    'nam', 'bhai', 'vai', 'vaia', 'apa', 'apu', 'kemon', 'kemne', 'kivabe', 'kothay', 'koto', 'kobe',
    'taka', 'bochor', 'chai', 'chaina', 'chao', 'lagbe', 'dorkar', 'hobe', 'jete', 'jabo', 'jaben',
    'pabo', 'pawa', 'porbo', 'porte', 'porar', 'pora', 'porasona', 'iccha', 'icche', 'nai', 'nei',
    'aschi', 'ashchi', 'bolen', 'bolbo', 'likhen', 'likhe', 'janen', 'janabo', 'valo', 'bhalo',
    'desh', 'swagoto', 'dhonnobad', 'bujhlam', 'bujhechi', 'thik', 'achha', 'ki', 'keno',
    'kore', 'korbo', 'korte', 'korchi', 'hoy', 'onek', 'khub',
    // Religious openings in Latin script are a Banglish signal for this
    // Bangladesh-focused bot; otherwise "Assalamu alaikum" would be read as
    // English and the whole reply would come back in English.
    'assalamu', 'assalamualaikum', 'assalamualikum', 'alaikum', 'salam', 'salaam', 'salamualaikum',
    'walaikum', 'walaikumsalam', 'waalaikumsalam', 'wa', 'namaste', 'namaskar',
    'adab', 'shalom', 'shubho', 'subho', 'inshaallah', 'mashallah', 'alhamdulillah'
  ];
  // Ambiguous on their own (some are English words too), so these only count
  // towards a threshold.
  const BANGLISH_WEAK = [
    'te', 'na', 'ha', 'hae', 'din', 'den', 'ache', 'ase', 'pore', 'pori', 'portechi',
    'jai', 'chan', 'chen', 'aseni', 'aschen', 'kotha', 'korta'
  ];

  function inferLanguage(text) {
    const s = U.str(text);
    if (/[\u0980-\u09FF]/.test(s)) return 'bn';
    const words = U.normalizeKey(s).split(' ').filter(Boolean);
    let strong = 0;
    let weak = 0;
    for (const w of words) {
      if (BANGLISH_STRONG.indexOf(w) > -1) strong++;
      else if (BANGLISH_WEAK.indexOf(w) > -1) weak++;
    }
    if (strong > 0) return 'banglish';
    if (weak >= 2) return 'banglish';
    if (weak === 1 && words.length <= 4) return 'banglish';
    return 'en';
  }

  function fieldValue(student, key) {
    if (!student) return null;
    if (student[key] !== undefined && student[key] !== null && student[key] !== '') return student[key];
    const extras = U.parseJsonObject(student.profile_json, {});
    return extras[key];
  }

  function hasValue(student, key) {
    if (key === 'english_score') {
      const test = U.normalizeText(fieldValue(student, 'english_test'));
      if (['none', 'plan'].includes(test)) return true;
      return !U.isBlank(fieldValue(student, 'english_score'));
    }
    if (key === 'date_of_birth') return !U.isBlank(fieldValue(student, 'date_of_birth')) || !U.isBlank(fieldValue(student, 'age'));
    const v = fieldValue(student, key);
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object' && v !== null) return Object.keys(v).length > 0;
    return !U.isBlank(v);
  }

  function programPlan(program) {
    return PROGRAM_FIELDS[program] || PROGRAM_FIELDS.BACHELOR;
  }

  function missingFields(student, program) {
    const plan = programPlan(program);
    return plan.required.filter((k) => !hasValue(student, k)).sort((a, b) => (FIELD_DEFS[a] || {}).priority - (FIELD_DEFS[b] || {}).priority);
  }

  function completeness(student, program) {
    const plan = programPlan(program);
    let total = 0;
    let got = 0;
    for (const k of plan.required) {
      total += 1;
      if (hasValue(student, k)) got += 1;
    }
    for (const k of plan.optional) {
      total += 0.5;
      if (hasValue(student, k)) got += 0.5;
    }
    return total ? U.clamp(Math.round((got / total) * 100), 0, 100) : 0;
  }

  function nextQuestions(student, program, asked, max, now) {
    const at = now === undefined ? Date.now() : now;
    const limit = max === undefined ? 2 : max;
    const askedMap = asked || {};
    const missing = missingFields(student, program);
    const questions = [];
    for (const key of missing) {
      const rec = askedMap[key] || {};
      const count = U.int(rec.count, 0);
      const last = U.num(rec.last_ms, 0);
      const justAsked = last > at - 10 * 60 * 1000;
      if (count >= 3 && justAsked) continue;
      questions.push(key);
      if (questions.length >= limit) break;
    }
    return { fields: questions, escalate: missing.length > 0 && questions.length === 0 };
  }

  function profileSummary(student) {
    if (!student) return '';
    const parts = [];
    if (student.full_name) parts.push('name: ' + student.full_name);
    if (student.highest_education) parts.push('education: ' + student.highest_education);
    if (student.graduation_year) parts.push('graduation: ' + student.graduation_year);
    if (student.gpa !== null && student.gpa !== undefined) parts.push('GPA: ' + student.gpa + (student.gpa_scale ? '/' + student.gpa_scale : ' (scale unknown)'));
    if (student.english_test) parts.push('English: ' + student.english_test + (student.english_score ? ' ' + student.english_score : ''));
    if (student.korean_level) parts.push('Korean: ' + student.korean_level);
    if (student.target_program) parts.push('program: ' + student.target_program);
    if (student.target_intake) parts.push('intake: ' + student.target_intake);
    if (student.backlogs !== null && student.backlogs !== undefined) parts.push('backlogs: ' + student.backlogs);
    return parts.join('; ');
  }

  function isReadyForEvaluation(student, program) {
    return missingFields(student, program).length === 0;
  }

  function applyExtraction(student, extraction, opts) {
    const options = opts || {};
    const threshold = options.confidenceThreshold === undefined ? 0.6 : options.confidenceThreshold;
    const out = Object.assign({}, student);
    const applied = [];
    const rejected = [];
    const conflicts = [];
    const pending = [];
    const fields = (extraction && extraction.fields) || {};

    for (const key of Object.keys(fields)) {
      if (!FIELD_DEFS[key]) continue;
      const pack = fields[key];
      const raw = pack && typeof pack === 'object' && Object.prototype.hasOwnProperty.call(pack, 'value') ? pack.value : pack;
      const confidence = pack && typeof pack === 'object' && pack.confidence !== undefined ? U.num(pack.confidence, 0.8) : 0.8;
      const evidence = pack && typeof pack === 'object' ? U.str(pack.evidence) : '';
      if (U.isBlank(raw)) continue;
      const valid = validateField(key, raw, out);
      if (!valid.ok) {
        rejected.push({ field: key, reason: valid.reason, value: raw });
        continue;
      }
      if (confidence < threshold) {
        pending.push({ field: key, value: valid.value, confidence: confidence, evidence: evidence });
        continue;
      }
      const current = fieldValue(out, key);
      const currentBlank = Array.isArray(current) ? current.length === 0 : (typeof current === 'object' && current !== null ? Object.keys(current).length === 0 : U.isBlank(current));
      const same = JSON.stringify(current) === JSON.stringify(valid.value);
      if (same) continue;
      if (!currentBlank) {
        const correction = (extraction.corrections || []).some((c) => c.field === key);
        if (correction && confidence >= 0.8) {
          out[key] = valid.value;
          applied.push({ field: key, value: valid.value, correction: true });
        } else {
          conflicts.push({ field: key, current: current, proposed: valid.value, evidence: evidence });
        }
        continue;
      }
      out[key] = valid.value;
      applied.push({ field: key, value: valid.value });
    }

    if (out.gpa !== null && out.gpa !== undefined) {
      const g = normalizeGpa(out.gpa, out.gpa_scale);
      out.gpa_normalized = g.normalized;
      if (g.needsScale) out.gpa_normalized = null;
    }
    if (out.date_of_birth) out.age = U.ageFromDob(out.date_of_birth, Date.now());
    if (out.target_program) out.completeness = completeness(out, out.target_program);
    return { student: out, applied: applied, rejected: rejected, conflicts: conflicts, pending: pending };
  }

  function deterministicExtract(text) {
    const s = U.str(text);
    const fields = {};
    const add = (key, value, confidence) => {
      if (!U.isBlank(value)) fields[key] = { value: value, confidence: confidence === undefined ? 0.7 : confidence, evidence: U.truncate(s, 160) };
    };
    const gpa = s.match(/(?:gpa|cgpa|grade)\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:\/|out of|on)\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (gpa) { add('gpa', Number(gpa[1]), 0.8); add('gpa_scale', Number(gpa[2]), 0.8); }
    const ielts = s.match(/ielts\s*[:=]?\s*([0-9](?:\.[0-9])?)/i);
    if (ielts) { add('english_test', 'IELTS', 0.85); add('english_score', Number(ielts[1]), 0.85); }
    const toefl = s.match(/toefl\s*[:=]?\s*([0-9]{2,3})/i);
    if (toefl) { add('english_test', 'TOEFL', 0.85); add('english_score', Number(toefl[1]), 0.85); }
    const pte = s.match(/\bpte\b\s*[:=]?\s*([0-9]{1,2}(?:\.[0-9])?)/i);
    if (pte) { add('english_test', 'PTE', 0.85); add('english_score', Number(pte[1]), 0.85); }
    const duo = s.match(/duolingo\s*[:=]?\s*([0-9]{2,3})/i);
    if (duo) { add('english_test', 'Duolingo', 0.85); add('english_score', Number(duo[1]), 0.85); }
    const topik = s.match(/topik\s*(?:level)?\s*([1-6])/i);
    if (topik) add('korean_level', 'TOPIK ' + topik[1], 0.85);
    const prog = detectProgram(s);
    if (prog) add('target_program', prog, 0.8);
    const intake = detectIntake(s);
    if (intake) add('target_intake', intake, 0.75);
    return { fields: fields, language: inferLanguage(s) };
  }

  EG.profile = {
    PROGRAMS, PROGRAM_FIELDS, FIELD_DEFS, COLUMNS, PRIORITY, EDU_LEVELS,
    defaultStudent, deserializeStudent, serializeStudent, normalizeCountry, normalizePhoneValue,
    normalizeDob, normalizeName, normalizeEducation, normalizeEnglishTest, normalizeKoreanLevel, topikNumber,
    normalizeGpa, validateField, detectProgram, detectIntake, inferLanguage,
    fieldValue, hasValue, programPlan, missingFields, completeness, nextQuestions,
    profileSummary, isReadyForEvaluation, applyExtraction, deterministicExtract
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.profile;
})(typeof globalThis !== 'undefined' ? globalThis : this);

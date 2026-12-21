// ============================================================================
//  Template selection, slot filling and the outgoing-reply safety guard.
//  Templates are data. These functions only choose and fill them.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const BANNED = [
    /guarantee/i, /guaranteed/i, /100\s*%/i, /sure\s+admission/i, /admission\s+sure/i,
    /visa\s+sure/i, /confirmed\s+admission/i, /no\s+risk/i, /we\s+will\s+get\s+you/i,
    /scholarship\s+guaranteed/i, /you\s+will\s+be\s+admitted/i, /we\s+promise/i
  ];

  function fill(body, slots) {
    const map = Object.assign({
      name: 'there', program: 'your programme', counselor: 'a counselor',
      questions: '', missing: '', summary: '', eligibility: '', next_step: '',
      agency: 'Endow Global Education', intake: 'your preferred intake'
    }, slots || {});
    let out = String(body || '');
    out = out.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, function (full, key) {
      const v = map[key];
      return v === null || v === undefined ? '' : String(v);
    });
    out = out.replace(/\{\{[^}]*\}\}/g, '');
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function selectTemplate(input) {
    const category = U.str(input.category);
    const language = U.str(input.language || 'en');
    const recent = U.asArray(input.recentIds, []);
    const all = (input.templates || []).filter((t) => t && t.active !== false && U.str(t.category) === category);
    if (!all.length) return null;
    let pool = all.filter((t) => U.str(t.language) === language);
    if (!pool.length && language === 'banglish') pool = all.filter((t) => U.str(t.language) === 'bn');
    if (!pool.length) pool = all.filter((t) => U.str(t.language) === 'en' || U.str(t.language) === 'any');
    if (!pool.length) pool = all;
    let candidates = pool.filter((t) => recent.indexOf(U.str(t.template_id)) < 0);
    if (!candidates.length) candidates = pool;
    candidates = candidates.slice().sort((a, b) => {
      const av = U.int(a.variation_no, 0);
      const bv = U.int(b.variation_no, 0);
      if (av !== bv) return av - bv;
      return U.str(a.template_id) < U.str(b.template_id) ? -1 : 1;
    });
    const seed = U.str(input.seed || '') + '|' + category + '|' + language;
    const idx = parseInt(U.hash(seed), 16) % candidates.length;
    return candidates[idx];
  }

  function composeSlots(input) {
    const student = input.student || {};
    const program = input.program || {};
    const counselor = input.counselor || {};
    const eligibility = input.eligibility || {};
    const questions = U.asArray(input.questions, []);
    return {
      name: U.str(student.preferred_name || student.full_name || 'there'),
      program: U.str(program.name || program.program_id || student.target_program || 'your programme'),
      counselor: U.str(counselor.name || 'a counselor'),
      questions: questions.length ? questions.map((q) => '• ' + q).join('\n') : '',
      missing: U.asArray(input.missing, []).join(', '),
      summary: U.str(input.summary || ''),
      eligibility: U.str(eligibility.summary || ''),
      next_step: U.str(input.nextStep || ''),
      intake: U.str(student.target_intake || 'your preferred intake'),
      agency: U.str(input.agency || 'Endow Global Education')
    };
  }

  function numbersIn(text) {
    const out = [];
    const re = /\d+(?:[.,]\d+)?/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) out.push(m[0].replace(',', '.'));
    return U.unique(out);
  }

  function allowedNumbers(input) {
    const blob = [
      JSON.stringify(input.facts || {}),
      JSON.stringify(input.questions || []),
      JSON.stringify(input.eligibility || {}),
      JSON.stringify(input.student || {}),
      JSON.stringify(input.counselor || {}),
      JSON.stringify(input.templates || [])
    ].join(' ');
    return new Set(numbersIn(blob));
  }

  function allowedUniversities(input) {
    const list = U.asArray(input.universities, []).map((x) => U.normalizeText(typeof x === 'string' ? x : x.university_name || x.university_id));
    return list.filter(Boolean);
  }

  function validateReply(input) {
    const text = U.str(input.text);
    const reasons = [];
    const maxChars = U.int(input.maxChars, 700);
    const maxQuestions = U.int(input.maxQuestions, 2);
    if (!text) reasons.push('empty');
    if (text.length > maxChars) reasons.push('too_long');
    if (text.indexOf('{{') > -1) reasons.push('unresolved_slot');
    for (const re of BANNED) if (re.test(text)) reasons.push('promise_or_guarantee');
    const q = (text.match(/\?/g) || []).length;
    if (q > maxQuestions) reasons.push('too_many_questions');
    if (/https?:\/\/|www\./i.test(text) && !(input.facts && input.facts.allowed_links)) reasons.push('unapproved_link');
    if (U.str(input.language) === 'bn' && !/[\u0980-\u09FF]/.test(text)) reasons.push('language_mismatch');

    const allowed = allowedNumbers(input);
    const nums = numbersIn(text);
    for (const n of nums) {
      if (!allowed.has(n)) {
        reasons.push('new_number:' + n);
        break;
      }
    }

    const unis = allowedUniversities(input);
    const uniRe = /([A-Z][A-Za-z&.'-]+(?:\s+[A-Z][A-Za-z&.'-]+){0,3})\s+(?:University|College|Institute)/g;
    let m;
    while ((m = uniRe.exec(text)) !== null) {
      const found = U.normalizeText(m[1]);
      if (unis.length && !unis.some((u) => u.includes(found) || found.includes(u))) {
        reasons.push('unapproved_university');
        break;
      }
    }

    return { ok: reasons.length === 0, reasons: U.unique(reasons), numbers: nums, questions: q };
  }

  function isDeterministicCategory(category) {
    return ['human_takeover', 'spam_warning', 'rate_limited', 'error', 'closing'].indexOf(U.str(category)) > -1;
  }

  EG.templates = {
    BANNED, fill, selectTemplate, composeSlots, numbersIn, allowedNumbers,
    allowedUniversities, validateReply, isDeterministicCategory
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.templates;
})(typeof globalThis !== 'undefined' ? globalThis : this);

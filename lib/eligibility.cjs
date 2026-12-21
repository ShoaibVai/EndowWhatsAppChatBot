// ============================================================================
//  Deterministic preliminary eligibility.
//  Rules:
//   · Empty requirement = not a criterion. Never zero.
//   · Missing mandatory data = Insufficient Information, never a fail.
//   · No configured requirement row = Insufficient Information, never Eligible.
//   · No invented criteria, no promises. A counselor makes the real decision.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const CATEGORY_RANK = { 'Not Eligible': 0, 'Insufficient Information': 1, 'Potentially Eligible': 2, 'Eligible': 3 };

  // Hard business rule: a lead must be 30 or younger to count as a real lead.
  // A programme may set a stricter max_age, but it can never raise this cap.
  const MAX_LEAD_AGE = U.MAX_LEAD_AGE || 30;

  function present(v) {
    return v !== null && v !== undefined && v !== '';
  }

  function n(v) {
    return U.num(v, null);
  }

  // Date of birth is authoritative when present; the age column is a fallback.
  function ageOf(student, todayMs) {
    const s = student || {};
    if (present(s.date_of_birth)) {
      const fromDob = U.ageFromDob(s.date_of_birth, todayMs);
      if (fromDob !== null) return fromDob;
    }
    return n(s.age);
  }

  function norm4(gpa, scale) {
    const g = n(gpa);
    const s = n(scale);
    if (g === null || s === null || s <= 0 || g < 0 || g > s) return null;
    return Math.round((g / s) * 4 * 100) / 100;
  }

  function parseMs(v) {
    if (!present(v)) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }

  function criterion(code, label, status, detail, mandatory) {
    return { code: code, label: label, status: status, detail: detail || '', mandatory: mandatory !== false };
  }

  function mergeRequirement(base, override) {
    const out = Object.assign({}, base || {});
    for (const k of Object.keys(override || {})) {
      if (present(override[k])) out[k] = override[k];
    }
    return out;
  }

  function activeRows(rows, todayMs) {
    return (rows || []).filter((r) => {
      if (r.active === false) return false;
      const from = parseMs(r.effective_from);
      const to = parseMs(r.effective_to);
      if (from !== null && todayMs < from) return false;
      if (to !== null && todayMs > to) return false;
      return true;
    });
  }

  function intakeMatches(req, student) {
    const want = U.str(student.target_intake);
    const have = U.str(req.intake);
    if (!have || have === '*') return true;
    if (!want) return null; // unknown, not a mismatch
    return want === have;
  }

  function pickRow(rows) {
    const sorted = rows.slice().sort((a, b) => {
      const ai = U.str(a.intake) && U.str(a.intake) !== '*' ? 0 : 1;
      const bi = U.str(b.intake) && U.str(b.intake) !== '*' ? 0 : 1;
      if (ai !== bi) return ai - bi;
      const af = parseMs(a.effective_from) || 0;
      const bf = parseMs(b.effective_from) || 0;
      return bf - af;
    });
    return sorted[0] || null;
  }

  function evaluateOne(student, req, program, todayMs) {
    const c = [];
    const p = U.parseJsonObject(student.profile_json, {});
    const get = (k) => (student[k] !== undefined && student[k] !== null && student[k] !== '' ? student[k] : p[k]);

    // GPA ---------------------------------------------------------------------
    if (present(req.gpa_min)) {
      const min = n(req.gpa_min);
      const reqScale = n(req.gpa_scale);
      if (min === null || reqScale === null || reqScale <= 0) {
        c.push(criterion('gpa_config', 'GPA requirement configuration', 'configuration_error', 'gpa_min or gpa_scale is missing', true));
      } else if (!present(student.gpa)) {
        c.push(criterion('gpa_missing', 'GPA', 'missing', 'GPA is not known yet', true));
      } else if (!present(student.gpa_scale)) {
        c.push(criterion('gpa_scale_missing', 'GPA scale', 'missing', 'GPA scale (4, 5, 10 or 100) is not known', true));
      } else {
        const sn = norm4(student.gpa, student.gpa_scale);
        const rn = norm4(min, reqScale);
        if (sn === null) c.push(criterion('gpa_invalid', 'GPA', 'missing', 'GPA is outside its stated scale', true));
        else if (sn + 0.01 < rn) c.push(criterion('gpa_below', 'GPA', 'fail', 'GPA ' + student.gpa + '/' + student.gpa_scale + ' is below the published minimum', true));
        else c.push(criterion('gpa_ok', 'GPA', 'pass', 'GPA meets the published minimum', true));
      }
    }

    // English / language test -------------------------------------------------
    // A sheet row can publish more than one accepted test (IELTS + TOEFL). The
    // student's own test decides which minimum applies; a different test is
    // "missing", never converted. MOI acceptance stands in for a missing test.
    const tests = [];
    if (present(req.language_test) && U.str(req.language_test) !== '*') {
      tests.push({ name: U.normalizeText(req.language_test), min: n(req.language_min) });
    }
    if (present(req.toefl_min)) tests.push({ name: 'toefl', min: n(req.toefl_min) });
    if (tests.length) {
      const haveTest = U.normalizeText(student.english_test);
      const score = n(student.english_score);
      const noTest = !haveTest || haveTest === 'none' || haveTest === 'plan';
      const match = tests.find((t) => t.name === haveTest);
      if (noTest && req.moi_accepted === true) {
        c.push(criterion('language_moi', 'English test', 'pass', 'Medium of instruction is accepted instead of a test score', true));
      } else if (noTest) {
        c.push(criterion('language_missing', 'English test', 'missing', 'No English test score is known yet', true));
      } else if (!match) {
        c.push(criterion('language_different_test', 'English test', 'missing', 'The published requirement accepts ' + tests.map((t) => t.name.toUpperCase()).join(' / ') + ', not ' + U.str(student.english_test), true));
      } else if (score === null) {
        c.push(criterion('language_score_missing', 'English score', 'missing', 'Test is known but the score is not', true));
      } else if (match.min !== null && score + 0.001 < match.min) {
        c.push(criterion('language_below', 'English score', 'fail', 'Score is below the published ' + match.name.toUpperCase() + ' minimum', true));
      } else {
        c.push(criterion('language_ok', 'English score', 'pass', 'Score meets the published minimum', true));
      }
    }

    // Korean ------------------------------------------------------------------
    if (req.korean_required === true) {
      const level = U.str(student.korean_level);
      const min = n(req.korean_min);
      if (!level) {
        c.push(criterion('korean_missing', 'Korean level', 'missing', 'Korean level is not known yet', true));
      } else if (min !== null) {
        const topik = EG.profile.topikNumber(level);
        if (topik === null) c.push(criterion('korean_non_numeric', 'Korean level', 'missing', 'A TOPIK level is needed to compare with the requirement', true));
        else if (topik < min) c.push(criterion('korean_below', 'Korean level', 'fail', 'TOPIK level is below the published minimum', true));
        else c.push(criterion('korean_ok', 'Korean level', 'pass', 'TOPIK level meets the published minimum', true));
      } else {
        c.push(criterion('korean_ok', 'Korean level', 'pass', 'A Korean level is recorded', true));
      }
    }

    // Backlogs ----------------------------------------------------------------
    if (present(req.backlogs_max)) {
      const max = n(req.backlogs_max);
      const have = n(student.backlogs);
      if (have === null) c.push(criterion('backlogs_missing', 'Backlogs', 'missing', 'Number of backlogs is not known yet', true));
      else if (have > max) c.push(criterion('backlogs_above', 'Backlogs', 'fail', 'Backlogs exceed the published maximum', true));
      else c.push(criterion('backlogs_ok', 'Backlogs', 'pass', 'Backlogs are within the published maximum', true));
    }

    // Work experience ---------------------------------------------------------
    if (req.work_experience_required === true) {
      const years = n(get('work_years'));
      const min = n(req.work_years_min);
      if (years === null) c.push(criterion('work_missing', 'Work experience', 'missing', 'Work experience is not known yet', true));
      else if (min !== null && years < min) c.push(criterion('work_below', 'Work experience', 'fail', 'Work experience is below the published minimum', true));
      else c.push(criterion('work_ok', 'Work experience', 'pass', 'Work experience meets the published minimum', true));
    }

    // Portfolio ---------------------------------------------------------------
    if (req.portfolio_required === true) {
      const docs = U.parseJsonObject(student.documents_status, {});
      const have = U.str(get('portfolio_url')) || docs.portfolio === true;
      if (!have) c.push(criterion('portfolio_missing', 'Portfolio', 'missing', 'A portfolio is required but not recorded', true));
      else c.push(criterion('portfolio_ok', 'Portfolio', 'pass', 'A portfolio is recorded', true));
    }

    // Interview --------------------------------------------------------------
    if (req.interview_required === true) {
      const ready = get('interview_ready') === true;
      if (!ready) c.push(criterion('interview_missing', 'Interview', 'missing', 'Interview readiness is not confirmed', true));
      else c.push(criterion('interview_ok', 'Interview', 'pass', 'Interview readiness is confirmed', true));
    }

    // Research ----------------------------------------------------------------
    if (req.research_required === true) {
      const area = U.str(get('research_area'));
      const pubs = n(get('publications'));
      if (!area && !(pubs > 0)) c.push(criterion('research_missing', 'Research', 'missing', 'Research area or publications are not recorded', true));
      else c.push(criterion('research_ok', 'Research', 'pass', 'Research background is recorded', true));
    }

    // Age ---------------------------------------------------------------------
    const minAge = n(program && program.min_age);
    const programMaxAge = n(program && program.max_age);
    // The global cap always applies, even when a programme leaves max_age null.
    const maxAge = programMaxAge === null ? MAX_LEAD_AGE : Math.min(programMaxAge, MAX_LEAD_AGE);
    if (minAge !== null || maxAge !== null) {
      const age = ageOf(student, todayMs);
      if (age === null) c.push(criterion('age_missing', 'Age', 'missing', 'Age or date of birth is not known', true));
      else if (minAge !== null && age < minAge) c.push(criterion('age_below', 'Age', 'fail', 'Age is below the programme minimum', true));
      else if (maxAge !== null && age > maxAge) {
        const detail = maxAge === MAX_LEAD_AGE ? 'Age is above the ' + MAX_LEAD_AGE + '-year lead limit' : 'Age is above the programme maximum';
        c.push(criterion('age_above', 'Age', 'fail', detail, true));
      } else c.push(criterion('age_ok', 'Age', 'pass', 'Age is within the programme range', true));
    }

    // Birth year --------------------------------------------------------------
    // Sheet rows publish "born in/after 1996" style limits. Missing date of
    // birth is Insufficient Information, never a pass.
    if (present(req.birth_year_min)) {
      const minYear = n(req.birth_year_min);
      const dob = U.str(get('date_of_birth'));
      const birthYear = dob ? Number(dob.slice(0, 4)) : null;
      if (minYear === null) c.push(criterion('birth_year_config', 'Birth year', 'configuration_error', 'birth_year_min is not a valid year', true));
      else if (!birthYear || !Number.isFinite(birthYear)) c.push(criterion('birth_year_missing', 'Birth year', 'missing', 'Date of birth is not known yet', true));
      else if (birthYear < minYear) c.push(criterion('birth_year_below', 'Birth year', 'fail', 'Birth year is earlier than the published limit', true));
      else c.push(criterion('birth_year_ok', 'Birth year', 'pass', 'Birth year meets the published limit', true));
    }

    // Deadline ----------------------------------------------------------------
    const deadlineList = (() => {
      const parsed = U.parseJson(req.deadline_dates, []);
      return Array.isArray(parsed) ? parsed.map((d) => U.str(d)).filter(Boolean) : [];
    })();
    const DAY_MS = 24 * 60 * 60 * 1000;
    if (deadlineList.length) {
      // Multiple published rounds: only "all rounds have passed" is a fail.
      const dates = deadlineList.map(parseMs).filter((x) => x !== null);
      if (!dates.length) {
        c.push(criterion('deadline_config', 'Deadline', 'configuration_error', 'deadline_dates contains no valid date', true));
      } else {
        const upcoming = dates.filter((d) => todayMs <= d + DAY_MS).sort((a, b) => a - b);
        if (!upcoming.length) c.push(criterion('deadline_passed', 'Deadline', 'fail', 'Every published deadline for this intake has passed', true));
        else c.push(criterion('deadline_ok', 'Deadline', 'pass', 'Next published deadline: ' + U.iso(upcoming[0]).slice(0, 10), true));
      }
    } else if (present(req.deadline)) {
      const dl = parseMs(req.deadline);
      if (dl === null) c.push(criterion('deadline_config', 'Deadline', 'configuration_error', 'deadline is not a valid date', true));
      else if (todayMs > dl + DAY_MS) c.push(criterion('deadline_passed', 'Deadline', 'fail', 'The published deadline for this intake has passed', true));
      else c.push(criterion('deadline_ok', 'Deadline', 'pass', 'The published deadline has not passed', true));
    }

    // Extra criteria ----------------------------------------------------------
    const extra = U.parseJson(Array.isArray(req.extra_criteria_json) ? req.extra_criteria_json : req.extra_criteria_json, []);
    if (Array.isArray(extra)) {
      for (const item of extra) {
        if (!item || !item.key) continue;
        const mandatory = item.mandatory !== false;
        const have = get(item.key);
        const op = U.str(item.op || 'eq');
        const want = item.value;
        const code = 'extra_' + U.normalizeKey(item.key).replace(/ /g, '_');
        if (op === 'exists') {
          if (present(have)) c.push(criterion(code, item.label || item.key, 'pass', '', mandatory));
          else c.push(criterion(code, item.label || item.key, mandatory ? 'missing' : 'warning', 'Not recorded', mandatory));
          continue;
        }
        if (!present(have)) {
          c.push(criterion(code, item.label || item.key, mandatory ? 'missing' : 'warning', 'Not recorded', mandatory));
          continue;
        }
        let ok = false;
        if (op === 'eq') ok = String(have).toLowerCase() === String(want).toLowerCase();
        else if (op === 'neq') ok = String(have).toLowerCase() !== String(want).toLowerCase();
        else if (op === 'gte') ok = n(have) !== null && n(have) >= n(want);
        else if (op === 'lte') ok = n(have) !== null && n(have) <= n(want);
        else if (op === 'gt') ok = n(have) !== null && n(have) > n(want);
        else if (op === 'lt') ok = n(have) !== null && n(have) < n(want);
        else if (op === 'includes') ok = U.asArray(have, []).map(String).map((x) => x.toLowerCase()).includes(String(want).toLowerCase()) || U.normalizeText(have).includes(U.normalizeText(want));
        else ok = true;
        c.push(criterion(code, item.label || item.key, ok ? 'pass' : (mandatory ? 'fail' : 'warning'), ok ? '' : 'Does not meet the configured criterion', mandatory));
      }
    }

    const mandatory = c.filter((x) => x.mandatory !== false);
    let category = 'Eligible';
    if (mandatory.some((x) => x.status === 'fail')) category = 'Not Eligible';
    else if (mandatory.some((x) => x.status === 'missing' || x.status === 'configuration_error')) category = 'Insufficient Information';
    else if (c.some((x) => x.status === 'missing' || x.status === 'warning' || x.status === 'configuration_error')) category = 'Potentially Eligible';

    return {
      university_id: U.str(req.university_id || '*'),
      university_name: U.str(req.university_name || 'Programme baseline'),
      program_id: U.str(req.program_id || (program && program.program_id) || ''),
      intake: U.str(req.intake || '*'),
      requirement_id: U.str(req.requirement_id || ''),
      category: category,
      criteria: c,
      reasons: U.unique(c.filter((x) => x.status !== 'pass').map((x) => x.code)),
      missing_fields: U.unique(c.filter((x) => x.status === 'missing' && x.mandatory !== false).map((x) => x.code))
    };
  }

  function summarizeCategory(category, programName, universityName) {
    const p = programName ? ' for ' + programName : '';
    const u = universityName && universityName !== 'Programme baseline' ? ' at ' + universityName : '';
    if (category === 'Eligible') return 'Preliminary check' + p + u + ': the recorded profile appears to meet the published minimums. A counselor must verify documents before any decision.';
    if (category === 'Potentially Eligible') return 'Preliminary check' + p + u + ': likely to meet the minimums, but some details still need verification.';
    if (category === 'Insufficient Information') return 'Preliminary check' + p + u + ': not enough verified information yet. The missing details are listed for the counselor.';
    return 'Preliminary check' + p + u + ': the recorded profile does not meet one or more published minimums. A counselor can review alternatives.';
  }

  function ageRejection(programId, ageGate, todayMs) {
    return {
      category: 'Not Eligible',
      program_id: programId,
      universities: [],
      best: null,
      missing_fields: [],
      reasons: ['age_above'],
      age_gate: ageGate,
      summary: 'Preliminary check: our programmes accept applicants up to ' + MAX_LEAD_AGE + ' years old. The date of birth provided is outside that limit, so this application cannot proceed.',
      disclaimer: 'Preliminary screening only. Not an admission decision or a promise.',
      generated_at: U.iso(todayMs)
    };
  }

  function evaluate(input) {
    const student = input.student || {};
    const program = input.program || {};
    const programId = U.str(program.program_id || student.target_program);
    const programName = U.str(program.name || programId);
    const todayMs = input.nowMs === undefined ? Date.now() : input.nowMs;
    const age = ageOf(student, todayMs);
    const ageGate = { limit: MAX_LEAD_AGE, age: age, over: age !== null && age > MAX_LEAD_AGE };

    if (program && program.active === false) {
      return {
        category: 'Not Eligible',
        program_id: programId,
        universities: [],
        best: null,
        missing_fields: [],
        reasons: ['program_inactive'],
        age_gate: ageGate,
        summary: 'Preliminary check: this programme is not currently open for new applications. A counselor can suggest an active programme.',
        disclaimer: 'Preliminary screening only. Not an admission decision or a promise.',
        generated_at: U.iso(todayMs)
      };
    }

    // The age gate also guards the early returns below, so a missing campaign
    // configuration can never let an over-30 lead through as Insufficient.
    // When requirement rows exist, evaluateOne reports age_above alongside any
    // other reason (for example birth_year_below).

    const rows = activeRows(input.requirements || [], todayMs)
      .filter((r) => !r.program_id || U.str(r.program_id) === programId || U.str(r.program_id) === '*')

    if (!rows.length) {
      if (ageGate.over) return ageRejection(programId, ageGate, todayMs);
      return {
        category: 'Insufficient Information',
        program_id: programId,
        universities: [],
        best: null,
        missing_fields: [],
        reasons: ['no_configured_requirements'],
        age_gate: ageGate,
        summary: 'Preliminary check: no published requirements are configured for ' + (programName || 'this programme') + ' yet. A counselor must confirm the criteria.',
        disclaimer: 'Preliminary screening only. Not an admission decision or a promise.',
        generated_at: U.iso(todayMs)
      };
    }

    const withIntake = [];
    let intakeUnknown = false;
    for (const r of rows) {
      const m = intakeMatches(r, student);
      if (m === null) intakeUnknown = true;
      if (m !== false) withIntake.push(r);
    }
    if (!withIntake.length) {
      if (ageGate.over) return ageRejection(programId, ageGate, todayMs);
      return {
        category: 'Insufficient Information',
        program_id: programId,
        universities: [],
        best: null,
        missing_fields: intakeUnknown ? ['target_intake'] : [],
        reasons: [intakeUnknown ? 'intake_unknown' : 'no_requirements_for_intake'],
        age_gate: ageGate,
        summary: 'Preliminary check: no published requirements match the selected intake. A counselor must confirm availability.',
        disclaimer: 'Preliminary screening only. Not an admission decision or a promise.',
        generated_at: U.iso(todayMs)
      };
    }

    const targets = U.asArray(student.target_universities, []).map((x) => U.str(x)).filter(Boolean);
    const byUniversity = new Map();
    for (const r of withIntake) {
      const key = U.str(r.university_id || '*');
      if (!byUniversity.has(key)) byUniversity.set(key, []);
      byUniversity.get(key).push(r);
    }

    let targetKeys = targets.length ? targets : (byUniversity.has('*') ? ['*'] : Array.from(byUniversity.keys()).filter((k) => k !== '*').slice(0, 20));
    if (!targetKeys.length) targetKeys = ['*'];

    const results = [];
    for (const key of targetKeys) {
      const specific = key === '*' ? [] : (byUniversity.get(key) || []);
      const baseline = key === '*' ? (byUniversity.get('*') || []) : (byUniversity.get('*') || []);
      const pickedSpecific = specific.length ? pickRow(specific) : null;
      const pickedBaseline = baseline.length ? pickRow(baseline) : null;
      const merged = mergeRequirement(pickedBaseline, pickedSpecific);
      if (!merged || !Object.keys(merged).length) {
        results.push({
          university_id: key,
          university_name: key === '*' ? 'Programme baseline' : key,
          program_id: programId,
          category: 'Insufficient Information',
          criteria: [criterion('no_requirements', 'Requirements', 'configuration_error', 'No active requirement row matches this university and intake', true)],
          reasons: ['no_requirements'],
          missing_fields: []
        });
        continue;
      }
      results.push(evaluateOne(student, merged, program, todayMs));
    }

    const sorted = results.slice().sort((a, b) => CATEGORY_RANK[b.category] - CATEGORY_RANK[a.category]);
    const best = sorted[0] || null;
    const category = best ? best.category : 'Insufficient Information';
    const missing = U.unique(results.flatMap((r) => r.missing_fields || []));
    const reasons = U.unique(results.flatMap((r) => r.reasons || []));

    return {
      category: category,
      program_id: programId,
      universities: results,
      best: best,
      missing_fields: missing,
      reasons: reasons,
      age_gate: ageGate,
      summary: summarizeCategory(category, programName, best && best.university_name),
      disclaimer: 'Preliminary screening only. Not an admission decision or a promise. Final decisions rest with the university and the counselor.',
      generated_at: U.iso(todayMs)
    };
  }

  EG.eligibility = {
    CATEGORY_RANK, MAX_LEAD_AGE, present, ageOf, norm4, activeRows, intakeMatches, pickRow,
    mergeRequirement, evaluateOne, evaluate, summarizeCategory
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.eligibility;
})(typeof globalThis !== 'undefined' ? globalThis : this);

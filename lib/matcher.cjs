// ============================================================================
//  University shortlist + cost estimator.
//
//  Pure and deterministic: no model, no network, no clock beyond the caller's
//  `nowMs`. It ranks the sheet mirror (`eg_universities`) against what the
//  student has told us, and estimates cost ONLY from fees published in the
//  sheet. A missing fee stays missing — it is never invented or converted with
//  an assumed exchange rate.
//
//  Eligibility itself is decided by lib/eligibility.cjs. This module only
//  orders universities that are already in the same programme track.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const TRACK_TO_PROGRAM = {
    MASTER: 'MASTER',
    'MASTER+PHD': 'MASTER',
    BACHELOR: 'BACHELOR',
    KLP: 'KLP',
    EAP: 'EAP'
  };

  function programOf(row) {
    return TRACK_TO_PROGRAM[String(row && row.degree_track || '').toUpperCase()] || '';
  }

  function money(v) {
    const n = U.num(v, null);
    return n === null || n < 0 ? null : n;
  }

  function tuitionRows(university) {
    const parsed = U.parseJson(university && university.tuition_json, []);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((r) => ({
        major: U.str(r && r.major),
        krw: money(r && r.krw),
        bdt: money(r && r.bdt)
      }))
      .filter((r) => r.krw !== null || r.bdt !== null);
  }

  // Cost is the first year/semester figure the sheet publishes per major.
  // `fx` is optional and caller-supplied ({ bdtPerKrw, usdPerKrw }); without it
  // only the currency actually written in the sheet is returned.
  function estimateCost(university, fx) {
    const rows = tuitionRows(university);
    if (!rows.length) return { known: false, majors: [], krw_min: null, krw_max: null, bdt_min: null, bdt_max: null, usd_min: null };
    const rates = fx || {};
    const krw = rows.map((r) => r.krw).filter((n) => n !== null);
    const bdt = rows.map((r) => {
      if (r.bdt !== null) return r.bdt;
      if (r.krw !== null && money(rates.bdtPerKrw) !== null) return Math.round(r.krw * rates.bdtPerKrw);
      return null;
    }).filter((n) => n !== null);
    const usd = rows.map((r) => {
      if (r.krw !== null && money(rates.usdPerKrw) !== null) return Math.round(r.krw * rates.usdPerKrw);
      return null;
    }).filter((n) => n !== null);
    return {
      known: true,
      majors: rows.map((r) => r.major).filter(Boolean).slice(0, 8),
      krw_min: krw.length ? Math.min.apply(null, krw) : null,
      krw_max: krw.length ? Math.max.apply(null, krw) : null,
      bdt_min: bdt.length ? Math.min.apply(null, bdt) : null,
      bdt_max: bdt.length ? Math.max.apply(null, bdt) : null,
      usd_min: usd.length ? Math.min.apply(null, usd) : null
    };
  }

  function requirementFor(university, requirements, programId) {
    const key = U.normalizeText(university && university.university_key);
    const list = (requirements || []).filter((r) => r && U.normalizeText(r.university_id) === key);
    return list.find((r) => U.str(r.program_id) === programId) || list[0] || null;
  }

  function scoreUniversity(student, university, requirement, options) {
    const opts = options || {};
    const programId = U.str(student && student.target_program);
    const reasons = [];
    let score = 0;

    if (programOf(university) === programId) {
      score += 40;
      reasons.push('same_programme');
    } else {
      score -= 50;
      reasons.push('other_programme');
    }

    // Field / major fit: a token overlap is enough, never a fuzzy guess.
    const field = U.normalizeText(student && student.programme_field);
    const majors = tuitionRows(university).map((r) => U.normalizeText(r.major)).join(' ');
    if (field && majors && (majors.indexOf(field) > -1 || field.split(' ').some((w) => w.length > 2 && majors.indexOf(w) > -1))) {
      score += 25;
      reasons.push('field_match');
    }

    if (requirement) {
      reasons.push('published_requirements');
      const gpa = U.num(student && student.gpa, null);
      const scale = U.num(student && student.gpa_scale, null);
      const gpaMin = U.num(requirement.gpa_min, null);
      const reqScale = U.num(requirement.gpa_scale, null);
      if (gpa !== null && scale !== null && gpaMin !== null && reqScale !== null && scale > 0) {
        if ((gpa / scale) * 4 + 0.001 >= gpaMin) {
          score += 20;
          reasons.push('gpa_meets');
        } else {
          score -= 40;
          reasons.push('gpa_below');
        }
      }

      const test = U.normalizeText(student && student.english_test);
      const mark = U.num(student && student.english_score, null);
      if (test && test !== 'none' && test !== 'plan' && mark !== null) {
        let min = null;
        if (test === 'ielts' && U.str(requirement.language_test).toUpperCase() === 'IELTS') min = U.num(requirement.language_min, null);
        if (test === 'toefl') min = U.num(requirement.toefl_min, null);
        if (min !== null) {
          if (mark + 0.001 >= min) {
            score += 15;
            reasons.push('english_meets');
          } else {
            score -= 25;
            reasons.push('english_below');
          }
        }
      }

      const dates = U.parseJson(requirement.deadline_dates, []);
      const now = Number(opts.nowMs === undefined ? Date.now() : opts.nowMs);
      const upcoming = (Array.isArray(dates) ? dates : []).map((d) => Date.parse(d)).filter((t) => Number.isFinite(t) && t + 86400000 >= now);
      if (upcoming.length) {
        score += 10;
        reasons.push('deadline_open');
      } else if (U.str(requirement.deadline) && Date.parse(requirement.deadline) + 86400000 >= now) {
        score += 10;
        reasons.push('deadline_open');
      } else if (U.str(requirement.deadline) || (Array.isArray(dates) && dates.length)) {
        score -= 20;
        reasons.push('deadline_passed');
      }
    }

    const cost = estimateCost(university, opts.fx);
    const budget = U.num(student && student.budget_usd, null);
    if (cost.usd_min !== null && budget !== null && budget > 0) {
      if (cost.usd_min <= budget) {
        score += 15;
        reasons.push('within_budget');
      } else {
        score -= 10;
        reasons.push('above_budget');
      }
    }

    return { score, reasons };
  }

  function shortlist(input) {
    const opts = input || {};
    const student = opts.student || {};
    const requirements = opts.requirements || [];
    const limit = Number(opts.limit || 5);
    const programId = U.str(student.target_program);
    const seen = {};
    const ranked = [];
    for (const university of (opts.universities || [])) {
      if (!university || !university.university_key) continue;
      if (university.active === false) continue;
      if (programId && programOf(university) !== programId) continue;
      if (seen[university.university_key]) continue;
      seen[university.university_key] = true;
      const requirement = requirementFor(university, requirements, programId);
      const scored = scoreUniversity(student, university, requirement, { nowMs: opts.nowMs, fx: opts.fx });
      const cost = estimateCost(university, opts.fx);
      ranked.push({
        university_key: university.university_key,
        university_name: university.university_name || university.university_key,
        degree_track: university.degree_track || '',
        score: scored.score,
        reasons: scored.reasons,
        tuition: cost
      });
    }
    ranked.sort((a, b) => (b.score - a.score) || String(a.university_name).localeCompare(String(b.university_name)));
    return ranked.slice(0, limit > 0 ? limit : 5);
  }

  // One deterministic sentence for the reply. Fees are quoted only when the
  // sheet actually published them; no symbol is attached to a missing number.
  // With an fx rate supplied, every figure is converted to BDT so the summary
  // never mixes BDT and KRW rows in one list.
  function describe(picks, language, opts) {
    const rows = (picks || []).filter((p) => p && p.university_name).slice(0, 3);
    if (!rows.length) return '';
    const isBn = U.normalizeText(language) === 'bn';
    const per = U.num(opts && opts.fx && opts.fx.bdtPerKrw, null);
    const useBdt = per !== null && per > 0;
    const range = (min, max) => Number(min).toLocaleString('en-US') + (max !== null && max !== undefined && max !== min ? '–' + Number(max).toLocaleString('en-US') : '');
    return rows.map((p) => {
      const t = p.tuition || {};
      if (useBdt) {
        const min = t.bdt_min !== null && t.bdt_min !== undefined ? Math.round(t.bdt_min)
          : (t.krw_min !== null && t.krw_min !== undefined ? Math.round(t.krw_min * per) : null);
        const max = t.bdt_max !== null && t.bdt_max !== undefined ? Math.round(t.bdt_max)
          : (t.krw_max !== null && t.krw_max !== undefined ? Math.round(t.krw_max * per) : null);
        if (min !== null) return p.university_name + ' (BDT ' + range(min, max) + ')';
        return p.university_name;
      }
      if (t.bdt_min !== null && t.bdt_min !== undefined) {
        return p.university_name + ' (BDT ' + range(t.bdt_min, t.bdt_max) + ')';
      }
      if (t.krw_min !== null && t.krw_min !== undefined) {
        return p.university_name + ' (KRW ' + range(t.krw_min, t.krw_max) + ')';
      }
      return p.university_name;
    }).join(isBn ? '; ' : '; ');
  }

  EG.matcher = {
    TRACK_TO_PROGRAM, programOf, tuitionRows, estimateCost, scoreUniversity, shortlist, describe
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.matcher;
})(typeof globalThis !== 'undefined' ? globalThis : this);

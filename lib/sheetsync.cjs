// ============================================================================
//  Endow Global Education — Google Sheet sync parsing (lib/sheetsync.cjs)
//
//  Pure functions. No Node APIs; safe inside an n8n Code node.
//
//  Converts the raw CSV exports of the "South Korea University Information
//  List by Endow" spreadsheet (3 tabs: D-4 KLP & EAP, D-2-2 Bachelors,
//  D-2-3 Masters) into:
//    · `eg_universities` rows — a structured daily mirror of every sheet row
//    · derived `eg_requirements` rows — so EG · 04 Eligibility keeps working
//      unchanged against the sheet as the source of truth
//
//  Parsing rules are documented in docs/sheet-sync.md. Raw cell text is always
//  preserved in a *_raw column; parsed values never overwrite the raw evidence.
//  A value is never invented: unparsable fields stay blank and the derived
//  requirement row is deactivated for counselor review.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});

  // ---------------------------------------------------------------------------
  // small local helpers (self-contained; no dependency on EG.util)
  // ---------------------------------------------------------------------------
  function isBlank(v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  }

  function clean(v) {
    // trim + collapse whitespace; '—', '--', '-' are sheet blanks
    const s = String(v === null || v === undefined ? '' : v).replace(/\u00a0/g, ' ').trim();
    if (!s || /^[—–-]+$/.test(s)) return '';
    return s;
  }

  function toNumber(v) {
    const s = clean(v);
    if (!s) return null;
    const n = Number(String(s).replace(/[^0-9.+-]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  // FNV-1a 32-bit hex — same algorithm as EG.util.hash
  function hash(value) {
    const s = typeof value === 'string' ? value : JSON.stringify(value);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  // ---------------------------------------------------------------------------
  // CSV — RFC-4180 style: quoted fields, embedded commas/newlines/quotes
  // ---------------------------------------------------------------------------
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inQuotes) {
        if (c === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
      } else if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r') { if (s[i + 1] === '\n') i++; row.push(field); field = ''; if (row.length > 1 || (row[0] || '').trim() !== '') rows.push(row); row = []; }
      else if (c === '\n') { row.push(field); field = ''; if (row.length > 1 || (row[0] || '').trim() !== '') rows.push(row); row = []; }
      else field += c;
    }
    row.push(field);
    if (row.length > 1 || (row[0] || '').trim() !== '') rows.push(row);
    return rows;
  }

  function normalizeHeader(h) {
    return String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  // Resolve tab columns. Candidates are tried in order: exact → startsWith →
  // includes, so 'gpa' can match both 'gpareq' and 'cgpareq'.
  function pickColumn(norms, candidates) {
    for (const cand of candidates) {
      const hit = norms.find((n) => n.norm === cand);
      if (hit) return hit.idx;
    }
    for (const cand of candidates) {
      const hit = norms.find((n) => n.norm.indexOf(cand) === 0);
      if (hit) return hit.idx;
    }
    for (const cand of candidates) {
      const hit = norms.find((n) => n.norm.indexOf(cand) > -1);
      if (hit) return hit.idx;
    }
    return -1;
  }

  // ---------------------------------------------------------------------------
  // field parsers
  // ---------------------------------------------------------------------------
  const MONTHS = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8,
    sep: 9, sept: 9, oct: 10, nov: 11, dec: 12
  };

  function resolveMonth(word) {
    const w = String(word || '').toLowerCase().replace(/\./g, '');
    if (!w) return null;
    if (MONTHS[w]) return MONTHS[w];
    for (const k of Object.keys(MONTHS)) {
      if (w.indexOf(k) === 0) return MONTHS[k];
    }
    return null;
  }

  const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t)?(?:ember)?|sept|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

  // 'YYYY-MM-DD' strings for every dated range found that carries an explicit
  // year. Yearless ranges ('19 October - 30 October') are deliberately ignored:
  // guessing a year would fabricate a deadline.
  function parseDeadlineDates(raw) {
    const s = String(raw || '');
    if (!s) return [];
    const out = [];
    const pad = (n) => (n < 10 ? '0' + n : String(n));
    const push = (y, m, d) => {
      if (!y || !m || !Number.isFinite(d) || d < 1 || d > 31) return;
      const iso = y + '-' + pad(m) + '-' + pad(d);
      if (out.indexOf(iso) < 0) out.push(iso);
    };
    // '12 October 2026' and '07–14 October 2026' (day(s) first)
    const dayFirst = new RegExp('(\\d{1,2})(?:\\s*[–—-]\\s*(\\d{1,2}))?\\s*' + MONTH_RE + '\\.?,?\\s*((?:19|20)\\d{2})', 'gi');
    let m;
    while ((m = dayFirst.exec(s)) !== null) {
      const y = Number(m[4]);
      const mo = resolveMonth(m[3]);
      push(y, mo, Number(m[1]));
      push(y, mo, Number(m[2]));
    }
    // 'Oct 22 - Nov 13, 2026' and 'Nov 16, 2026' (month first)
    const monthFirst = new RegExp(MONTH_RE + '\\.?\\s*(\\d{1,2})(?:\\s*[–—-]\\s*(?:' + MONTH_RE + '\\.?\\s*)?(\\d{1,2}))?\\s*,?\\s*((?:19|20)\\d{2})', 'gi');
    while ((m = monthFirst.exec(s)) !== null) {
      const y = Number(m[5]);
      const mo1 = resolveMonth(m[1]);
      push(y, mo1, Number(m[2]));
      push(y, m[3] ? resolveMonth(m[3]) : mo1, Number(m[4]));
    }
    out.sort();
    return out;
  }

  // "1996 / 32 years old limit" → earliest birth year mentioned (born in/after)
  function parseBirthYear(raw) {
    const years = String(raw || '').match(/\b(?:19|20)\d{2}\b/g);
    if (!years || !years.length) return null;
    return Math.min.apply(null, years.map(Number));
  }

  // GPA text → { min5, min4 }. Handles the dual-scale convention
  // "4 or Above out of 5 | 3 or above out of 4". A single bare number uses the
  // tab's default scale (Masters CGPA → 4.0; other tabs → 5.0). "No minimum"
  // means no criterion.
  function parseGpa(raw, defaultScale) {
    const s = String(raw || '');
    if (!s || /no\s*minimum/i.test(s)) return { min5: null, min4: null };
    let min5 = null;
    let min4 = null;
    const pair = /([\d.]+)\s*(?:or\s*above|and\s*above)?\s*out of\s*([45])/gi;
    let m;
    while ((m = pair.exec(s)) !== null) {
      const v = Number(m[1]);
      if (!Number.isFinite(v)) continue;
      if (m[2] === '5') min5 = v; else min4 = v;
    }
    if (min5 === null && min4 === null) {
      const bare = s.match(/\b\d+(?:\.\d+)?\b/g);
      const vals = (bare || []).map(Number).filter((v) => v > 0 && v <= 5);
      if (vals.length) {
        if (defaultScale === 4) min4 = vals[0]; else min5 = vals[0];
      }
    }
    return { min5, min4 };
  }

  function parseToeflMin(raw) {
    const m = String(raw || '').match(/toefl\D{0,15}(\d{2,3})/i);
    if (!m) return null;
    const n = Number(m[1]);
    return n >= 30 && n <= 120 ? n : null;
  }

  function parseTopikMin(raw) {
    const m = String(raw || '').match(/topik\D{0,12}(\d)/i);
    return m ? Number(m[1]) : null;
  }

  // English requirement text → { test, min, toefl, topik, moi }
  function parseLanguage(raw) {
    const s = String(raw || '');
    const lower = s.toLowerCase();
    const moi = lower.indexOf('without ielts') > -1 || /\bmoi\b/.test(lower);
    const topik = parseTopikMin(s);
    const toefl = parseToeflMin(s);
    let test = '';
    let min = null;
    const mIelts = s.match(/ielts\D{0,20}?([4-8](?:\.\d{1,2})?)/i);
    if (mIelts) {
      test = 'IELTS';
      min = Number(mIelts[1]);
    } else {
      const mBare = s.match(/\b([4-8](?:\.\d)?)\b/);
      if (mBare) {
        test = 'IELTS';
        min = Number(mBare[1]);
      }
    }
    if (!test && topik !== null) test = 'TOPIK';
    if (!test && /cefr/i.test(s)) test = 'CEFR';
    return { test, min, toefl, topik, moi };
  }

  // '38,00,000' → 3800000 (Indian/lakh grouping), '₩1.8M' → 1800000
  function parseKrw(text) {
    const s = String(text || '');
    if (!s) return null;
    const mM = s.match(/([\d.]+)\s*[Mm]\b/);
    if (mM) return Math.round(Number(mM[1]) * 1000000);
    const digits = s.replace(/[^0-9]/g, '');
    if (!digits) return null;
    const n = Number(digits);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  // Bullet/major list cell → [{ major, krw, bdt }]
  // Handles every convention the sheet uses:
  //   '• Public Administration — 38,00,000 ( 316716.78 BDT )'   (dash, same line)
  //   '• Global Education — 34,26,000 ( 285545.18 BDT )'        (BDT on a
  //   continuation line starting with '(')
  //   '• International Business (AI & IT) 3.5 lakh BDT'         (no dash, BDT only)
  //   '🌎 Global MBA'                                           (emoji bullets)
  function parseMajorsTuition(cell) {
    const s = String(cell || '');
    if (!s) return [];
    const entries = [];
    for (const rawLine of s.split(/\r?\n/)) {
      const line = clean(rawLine);
      if (!line) continue;
      // continuation: a parenthesised BDT/fee tail belongs to the previous entry
      if (/^\(/.test(line) && entries.length) {
        entries[entries.length - 1] += ' ' + line;
        continue;
      }
      for (const piece of line.split(/\u2022|•/)) {
        const cleaned = clean(piece.replace(/^[^A-Za-z0-9(]+/, ''));
        if (cleaned && !/^[—–-]+$/.test(cleaned)) entries.push(cleaned);
      }
    }
    const out = [];
    for (const entry of entries) {
      const parts = entry.split(/\s[—–]\s|\s+-\s+|\s+—\s+/);
      let major = '';
      let rest = '';
      if (parts.length > 1) {
        major = clean(parts[0]).replace(/\s*\(.*?BDT\s*\)\s*$/i, '').trim();
        rest = parts.slice(1).join(' — ');
      } else {
        // no dash: a digit starts the tuition tail
        const cut = entry.search(/\d/);
        if (cut > -1) {
          major = clean(entry.slice(0, cut));
          rest = entry.slice(cut);
        } else {
          major = clean(entry);
        }
      }
      if (!major) continue;
      const krwSource = (rest.split(/\(+/)[0] || '');
      const krw = /bdt|lakh/i.test(krwSource) ? null : parseKrw(krwSource);
      const mBdt = rest.match(/([\d.,]+)\s*(?:lakh\s*)?bdt/i);
      let bdt = null;
      if (mBdt) {
        bdt = Number(mBdt[1].replace(/,/g, ''));
        if (/lakh/i.test(mBdt[0])) bdt = bdt * 100000;
      }
      out.push({ major, krw: krw || null, bdt: bdt || null });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // tabs
  // ---------------------------------------------------------------------------
  const TAB_DEFS = {
    KLP_EAP: {
      cols: {
        row_no: ['no'],
        university: ['university'],
        location: ['location'],
        language: ['languagetrack', 'language'],
        dob: ['dob'],
        gpa: ['gpa'],
        visa: ['visa'],
        majors: ['pathwaymajors', 'majors'],
        language_tuition: ['d4languagetuition', 'languagetuition'],
        scholarship: [],
        deadline: [],
        housing: ['housing'],
        insurance: ['insurance'],
        fee_application: ['applicationfee'],
        fee_admission: ['admissionfee'],
        remarks: ['remarks']
      },
      gpaScale: 5
    },
    BACHELORS: {
      cols: {
        row_no: ['no'],
        university: ['university'],
        location: ['location'],
        language: ['ielts', 'language'],
        dob: ['dob'],
        gpa: ['gpa'],
        visa: [],
        majors: ['majors'],
        language_tuition: [],
        scholarship: ['scholarship'],
        deadline: ['applicationdeadline', 'deadline'],
        housing: ['housing'],
        insurance: ['insurance'],
        fee_application: ['applicationfee'],
        fee_admission: ['admissionfee'],
        remarks: ['remarks']
      },
      gpaScale: 5
    },
    MASTERS: {
      cols: {
        row_no: ['no'],
        university: ['university'],
        location: ['location'],
        language: ['ielts', 'englishtrack', 'language'],
        dob: ['dob'],
        gpa: ['cgpa', 'gpa'],
        visa: [],
        degree: ['degree'],
        majors: ['majors'],
        language_tuition: [],
        scholarship: ['scholarship'],
        deadline: ['applicationdeadline', 'deadline'],
        housing: ['housing'],
        insurance: ['insurance'],
        fee_application: ['applicationfee'],
        fee_admission: ['admissionfee'],
        remarks: ['remarks']
      },
      gpaScale: 4
    }
  };

  function universityKey(name) {
    let n = String(name || '').toUpperCase();
    n = n.replace(/\([^)]*\)/g, ' ');
    n = n.replace(/\bEAP\s*\+?\s*BACHELORS?\b|\bEAP\b|\bKLP\b|\bE-?VISA\b|\bREGIONAL\b|\b2\s*YEARS?\b/g, ' ');
    n = n.replace(/[^A-Z0-9]/g, '');
    return n || 'UNKNOWN';
  }

  function normalizeDegree(value, tab) {
    const v = clean(value);
    if (tab === 'MASTERS') {
      if (/phd/i.test(v)) return 'MASTER+PHD';
      if (/master/i.test(v)) return 'MASTER';
      return v ? 'MASTER' : '';
    }
    if (tab === 'BACHELORS') return 'BACHELOR';
    return v; // KLP_EAP: degree lives in the Language/Track text
  }

  function parseTab(tab, csv, opts) {
    const def = TAB_DEFS[tab];
    if (!def || isBlank(csv)) return [];
    const grid = parseCsv(csv);
    // header row = first row containing a 'university' cell
    let headerIdx = -1;
    for (let i = 0; i < Math.min(grid.length, 6); i++) {
      if (grid[i].some((c) => normalizeHeader(c).indexOf('university') > -1)) { headerIdx = i; break; }
    }
    if (headerIdx < 0) return [];
    const norms = grid[headerIdx]
      .map((c, idx) => ({ idx, norm: normalizeHeader(c) }))
      .filter((n) => n.norm !== '');
    const col = {};
    for (const key of Object.keys(def.cols)) col[key] = pickColumn(norms, def.cols[key]);

    const rows = [];
    // Stable ids: a row keeps its identity when a new row is inserted above it
    // in the sheet. Positional ids (`MASTERS-03`) shifted on every insert and
    // orphaned the derived requirement rows. Collisions (the same university
    // and degree track twice) get a short hash of the distinguishing cells.
    const usedIds = new Set();
    const stableId = (base, seed) => {
      let id = base;
      if (usedIds.has(id)) id = base + '-' + hash(base + '|' + seed).slice(0, 4);
      let n = 2;
      while (usedIds.has(id)) id = base + '-' + n++;
      usedIds.add(id);
      return id;
    };
    for (let i = headerIdx + 1; i < grid.length; i++) {
      const cells = grid[i];
      const get = (key) => (col[key] > -1 ? cells[col[key]] : '');
      const name = clean(get('university'));
      const rowNo = toNumber(get('row_no'));
      if (!name || rowNo === null) continue; // title / trailing numbered empties

      const lang = parseLanguage(get('language'));
      const gpa = parseGpa(get('gpa'), def.gpaScale);
      const dobRaw = clean(get('dob'));
      const deadlineRaw = clean(get('deadline'));
      const deadlineDates = parseDeadlineDates(deadlineRaw);
      // degree_track: Masters tab has an explicit Degree column; Bachelors is
      // fixed; KLP/EAP rows are EAP unless KLP is named in the row.
      const degreeTrack = tab === 'MASTERS'
        ? normalizeDegree(get('degree'), tab)
        : tab === 'BACHELORS'
          ? 'BACHELOR'
          : (/\bKLP\b/i.test(name + ' ' + clean(get('language'))) ? 'KLP' : 'EAP');
      const key = universityKey(name);
      const collisionSeed = [clean(get('location')), clean(get('language')), clean(get('visa'))].join('|');

      rows.push({
        university_row_id: stableId(tab + '-' + key + '-' + (degreeTrack || 'NA'), collisionSeed),
        sheet_tab: tab,
        row_no: rowNo,
        university_name: name,
        university_key: key,
        location: clean(get('location')),
        degree_track: degreeTrack,
        visa_type: clean(get('visa')),
        language_req_raw: clean(get('language')),
        language_test: lang.test,
        language_min: lang.min,
        toefl_min: lang.toefl,
        topik_min: lang.topik,
        moi_accepted: lang.moi,
        dob_req_raw: dobRaw,
        birth_year_min: parseBirthYear(dobRaw),
        gpa_req_raw: clean(get('gpa')),
        gpa_min_5: gpa.min5,
        gpa_min_4: gpa.min4,
        deadline_raw: deadlineRaw,
        deadline_dates: deadlineDates.length ? JSON.stringify(deadlineDates) : '',
        tuition_json: JSON.stringify(parseMajorsTuition(get('majors'))),
        language_tuition: clean(get('language_tuition')),
        scholarship_raw: clean(get('scholarship')),
        fee_application: clean(get('fee_application')),
        fee_admission: clean(get('fee_admission')),
        fee_housing: clean(get('housing')),
        fee_insurance: clean(get('insurance')),
        remarks: clean(get('remarks')),
        source_url: opts.sourceUrl,
        active: true,
        synced_at: opts.nowIso
      });
    }
    return rows;
  }

  // Parse all three tab CSV exports. Returns { rows, problems }.
  function syncAll(files, opts) {
    const options = Object.assign({ nowIso: new Date().toISOString(), sourceUrl: '' }, opts || {});
    const rows = [];
    const problems = [];
    const defs = [
      ['KLP_EAP', files && files.klpEap],
      ['BACHELORS', files && files.bachelors],
      ['MASTERS', files && files.masters]
    ];
    for (const def of defs) {
      const parsed = parseTab(def[0], def[1], options);
      if (!parsed.length) problems.push(def[0]);
      for (const r of parsed) rows.push(r);
    }
    return { rows, problems };
  }

  // ---------------------------------------------------------------------------
  // eg_requirements derivation — keeps EG · 04 Eligibility working unchanged
  // ---------------------------------------------------------------------------
  function programFor(row) {
    if (row.sheet_tab === 'MASTERS') return 'MASTER';
    if (row.sheet_tab === 'BACHELORS') return 'BACHELOR';
    return row.degree_track === 'KLP' ? 'KLP' : 'EAP';
  }

  function deriveRequirement(row, opts) {
    const options = opts || {};
    const now = options.nowIso || row.synced_at || new Date().toISOString();
    const sourceUrl = options.sourceUrl || row.source_url || '';
    const programId = programFor(row);

    // GPA: prefer the 4.0-scale figure, fall back to the 5.0-scale one. The
    // eligibility engine normalises both linearly, so either is comparable.
    let gpaMin = null;
    let gpaScale = null;
    if (row.gpa_min_4 !== null && row.gpa_min_4 !== undefined) {
      gpaMin = row.gpa_min_4;
      gpaScale = 4;
    } else if (row.gpa_min_5 !== null && row.gpa_min_5 !== undefined) {
      gpaMin = row.gpa_min_5;
      gpaScale = 5;
    }

    // Language: an explicit IELTS minimum becomes the criterion. MOI-accepted
    // rows get no language criterion (the engine treats blank as "no
    // criterion", never as zero). TOPIK becomes the Korean criterion.
    const hasLanguage = row.language_test === 'IELTS' && row.language_min !== null && row.language_min !== undefined && !row.moi_accepted;
    const topik = row.topik_min;

    const deadlineDates = (() => {
      try { return JSON.parse(row.deadline_dates || '[]'); } catch (e) { return []; }
    })();
    // The legacy `deadline` field is the nearest upcoming round; if every
    // published round is in the past, the latest one is kept so the evidence
    // is not lost. The full list travels in `deadline_dates` for the engine.
    const todayIso = String(options.nowIso || now).slice(0, 10);
    const sortedDates = deadlineDates.slice().sort();
    const upcoming = sortedDates.filter((d) => d >= todayIso);
    const deadline = upcoming.length
      ? upcoming[0]
      : (sortedDates.length ? sortedDates[sortedDates.length - 1] : '');

    const notes = [];
    if (row.moi_accepted) notes.push('MOI accepted per sheet — no English criterion set');
    if (row.toefl_min !== null && row.toefl_min !== undefined) notes.push('TOEFL ' + row.toefl_min + ' mentioned');
    if (row.sheet_tab === 'MASTERS' && row.degree_track === 'MASTER+PHD') notes.push('Sheet lists PhD too — counselor confirms');

    // No parsable criterion at all → the row would auto-pass every student.
    // Deactivate for review instead of inventing thresholds.
    const hasCriterion = gpaMin !== null || hasLanguage || topik !== null;
    const active = hasCriterion;
    if (!active) notes.push('needs_review: no parsable criterion in sheet row');

    return {
      requirement_id: 'SHEET-' + row.university_row_id,
      university_id: row.university_key,
      university_name: row.university_name,
      program_id: programId,
      intake: '*',
      gpa_min: gpaMin,
      gpa_scale: gpaScale,
      language_test: hasLanguage ? 'IELTS' : '',
      language_min: hasLanguage ? row.language_min : null,
      // MOI acceptance replaces an English test: carrying a TOEFL minimum next
      // to it would fail a student the sheet says is admitted without a test.
      toefl_min: row.moi_accepted ? null : (row.toefl_min === undefined ? null : row.toefl_min),
      moi_accepted: row.moi_accepted === true,
      birth_year_min: row.birth_year_min === undefined ? null : row.birth_year_min,
      korean_required: topik !== null,
      korean_min: topik,
      backlogs_max: null,
      work_experience_required: false,
      work_years_min: null,
      portfolio_required: false,
      interview_required: false,
      research_required: false,
      deadline: deadline,
      deadline_dates: deadlineDates.length ? JSON.stringify(sortedDates) : '',
      tuition_usd: null,
      scholarship_available: !isBlank(row.scholarship_raw),
      extra_criteria_json: '[]',
      source: sourceUrl,
      active: active,
      effective_from: '',
      effective_to: '',
      notes: notes.join('; ').slice(0, 1000),
      updated_at: now
    };
  }

  EG.sheetsync = {
    parseCsv,
    parseTab,
    syncAll,
    deriveRequirement,
    programFor,
    universityKey,
    parseLanguage,
    parseGpa,
    parseBirthYear,
    parseDeadlineDates,
    parseMajorsTuition,
    parseKrw,
    hash
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.sheetsync;
})(typeof globalThis !== 'undefined' ? globalThis : this);

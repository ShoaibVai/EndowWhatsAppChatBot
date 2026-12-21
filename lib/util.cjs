// ============================================================================
//  Shared utilities — no Node APIs, safe inside an n8n Code node.
//  Loaded by tests with require() and injected into Code nodes by the builder.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});

  // Bundled related questions: maximum 3 questions per message by default.
  // EG · 02 and EG · 06 read the same constant so composer and guard stay aligned.
  const MAX_QUESTIONS_DEFAULT = 3;

  // Constant-time string compare. A plain `got === expected` exits on the
  // first differing byte, which leaks the shared secret through timing.
  // Length differences are folded into the accumulator, never returned early.
  function safeEqual(a, b) {
    const x = String(a === null || a === undefined ? '' : a);
    const y = String(b === null || b === undefined ? '' : b);
    let diff = x.length ^ y.length;
    const len = Math.max(x.length, y.length);
    for (let i = 0; i < len; i++) {
      diff |= (i < x.length ? x.charCodeAt(i) : 0) ^ (i < y.length ? y.charCodeAt(i) : 0);
    }
    return diff === 0;
  }

  function isBlank(v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  }

  function num(v, fallback) {
    if (isBlank(v)) return fallback === undefined ? null : fallback;
    if (typeof v === 'number') return Number.isFinite(v) ? v : fallback === undefined ? null : fallback;
    // A string with no digit at all ("N/A", "not available", "abc") is not zero.
    // Number('') is 0, which used to turn a model's "N/A" into a 0.00 GPA.
    const cleaned = String(v).replace(/[^0-9.+-]/g, '');
    if (!/[0-9]/.test(cleaned)) return fallback === undefined ? null : fallback;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback === undefined ? null : fallback;
  }

  function int(v, fallback) {
    const n = num(v, null);
    return n === null ? (fallback === undefined ? null : fallback) : Math.trunc(n);
  }

  function bool(v, fallback) {
    if (typeof v === 'boolean') return v;
    if (isBlank(v)) return fallback === undefined ? false : fallback;
    const s = String(v).trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'ha', 'hae', 'thik'].includes(s)) return true;
    if (['false', '0', 'no', 'n', 'na', 'nah'].includes(s)) return false;
    return fallback === undefined ? false : fallback;
  }

  function str(v, fallback) {
    if (isBlank(v)) return fallback === undefined ? '' : fallback;
    return String(v).trim();
  }

  function truncate(v, max) {
    const s = String(v === null || v === undefined ? '' : v);
    return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)) + '…';
  }

  // FNV-1a 32-bit, hex. Enough for dedupe/anti-repeat keys; not security.
  function hash(value) {
    const s = typeof value === 'string' ? value : JSON.stringify(value);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  function normalizeText(v) {
    return str(v).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function normalizeKey(v) {
    return normalizeText(v).replace(/[^a-z0-9\u0980-\u09ff]+/g, ' ').trim();
  }

  function parseJson(v, fallback) {
    if (v === null || v === undefined) return fallback;
    if (typeof v === 'object') return v;
    try {
      const s = String(v).trim();
      if (!s) return fallback;
      return JSON.parse(s);
    } catch (e) {
      return fallback;
    }
  }

  function parseJsonObject(v, fallback) {
    const parsed = parseJson(v, fallback === undefined ? {} : fallback);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : (fallback === undefined ? {} : fallback);
  }

  function asArray(v, fallback) {
    const fb = fallback === undefined ? [] : fallback;
    if (Array.isArray(v)) return v;
    if (isBlank(v)) return fb;
    if (typeof v === 'string') {
      const parsed = parseJson(v, null);
      if (Array.isArray(parsed)) return parsed;
      return v.split(',').map((x) => x.trim()).filter(Boolean);
    }
    return fb;
  }

  function unique(arr) {
    const seen = new Set();
    const out = [];
    for (const x of arr || []) {
      const k = typeof x === 'string' ? x : JSON.stringify(x);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(x);
      }
    }
    return out;
  }

  function sortBy(arr, fn) {
    return (arr || []).slice().sort((a, b) => {
      const av = fn(a);
      const bv = fn(b);
      if (av < bv) return -1;
      if (av > bv) return 1;
      return 0;
    });
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function nowMs() {
    return Date.now();
  }

  function iso(ms) {
    return new Date(ms === undefined ? Date.now() : ms).toISOString();
  }

  function ageFromDob(dob, atMs) {
    const d = new Date(dob);
    if (Number.isNaN(d.getTime())) return null;
    const at = new Date(atMs === undefined ? Date.now() : atMs);
    let age = at.getUTCFullYear() - d.getUTCFullYear();
    const m = at.getUTCMonth() - d.getUTCMonth();
    if (m < 0 || (m === 0 && at.getUTCDate() < d.getUTCDate())) age--;
    return age >= 0 && age < 120 ? age : null;
  }

  function digits(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[^0-9]/g, '');
  }

  function escapeRe(v) {
    return String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function percent(part, total) {
    if (!total) return 0;
    return Math.round((part / total) * 100);
  }

  function first(arr) {
    return Array.isArray(arr) && arr.length ? arr[0] : null;
  }

  function compactObject(obj) {
    const out = {};
    for (const k of Object.keys(obj || {})) {
      if (obj[k] !== null && obj[k] !== undefined && obj[k] !== '') out[k] = obj[k];
    }
    return out;
  }

  function mergeDefined(base, patch) {
    const out = Object.assign({}, base || {});
    for (const k of Object.keys(patch || {})) {
      if (patch[k] !== undefined) out[k] = patch[k];
    }
    return out;
  }

  function shortId(prefix) {
    const p = prefix ? String(prefix) + '-' : '';
    return p + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }

  function tokenize(v) {
    return normalizeKey(v).split(' ').filter((w) => w.length > 2);
  }

  function includesAny(text, words) {
    const t = normalizeText(text);
    return (words || []).some((w) => t.includes(normalizeText(w)));
  }

  function formatList(items, max) {
    const arr = (items || []).filter(Boolean);
    if (!arr.length) return '';
    const cut = max && arr.length > max ? arr.slice(0, max) : arr;
    if (cut.length === 1) return cut[0];
    if (cut.length === 2) return cut[0] + ' and ' + cut[1];
    return cut.slice(0, -1).join(', ') + ', and ' + cut[cut.length - 1];
  }

  // Dhaka is a fixed UTC+6 offset (no DST), so a quiet-hours check needs no tz
  // database and stays pure. Returns true when the local hour is inside
  // [start, end), with wrap-around for the usual 22:00–09:00 window.
  function quietHours(nowMs, start, end, offsetMinutes) {
    const s = Number(start);
    const e = Number(end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s === e) return false;
    const off = Number.isFinite(Number(offsetMinutes)) ? Number(offsetMinutes) : 360;
    const local = new Date((nowMs === undefined ? Date.now() : Number(nowMs)) + off * 60 * 1000);
    const hour = local.getUTCHours();
    return s < e ? (hour >= s && hour < e) : (hour >= s || hour < e);
  }

  // Manager duty hours (Asia/Dhaka, fixed offset). While the human manager is
  // on duty the bot stays silent; outside the shift and on the off day the
  // bot handles every chat. Same pure-offset approach as quietHours.
  const DUTY_OFF_DAY_NAMES = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

  function dutyOffDays(value) {
    if (Array.isArray(value)) {
      const arr = value.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6);
      return arr.length ? unique(arr) : [5];
    }
    const blank = value === undefined || value === null || String(value).trim() === '';
    if (blank) return [5];
    const out = [];
    for (const part of String(value).split(/[,\s]+/)) {
      const token = part.trim().toLowerCase();
      if (!token) continue;
      let d = null;
      const key = token.slice(0, 3);
      if (DUTY_OFF_DAY_NAMES[key] !== undefined && key.length >= 3) d = DUTY_OFF_DAY_NAMES[key];
      else if (/^[0-6]$/.test(token)) d = Number(token);
      if (d !== null && out.indexOf(d) < 0) out.push(d);
    }
    return out.length ? out : [5];
  }

  function dutyHour(value, fallback) {
    if (isBlank(value)) return fallback;
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return ((Math.trunc(n) % 24) + 24) % 24;
  }

  function dutyState(nowMs, opts) {
    const o = opts || {};
    const enabled = o.enabled === undefined
      ? true
      : !(o.enabled === false || /^(false|0|no|off)$/i.test(String(o.enabled).trim()));
    const start = dutyHour(o.start, 9);
    const end = dutyHour(o.end, 18);
    const offset = Number.isFinite(Number(o.offsetMinutes)) ? Number(o.offsetMinutes) : 360;
    const offDays = dutyOffDays(o.offDays);
    const at = nowMs === undefined ? Date.now() : Number(nowMs);
    const local = new Date(at + offset * 60 * 1000);
    const day = local.getUTCDay();
    const msOfDay = ((local.getUTCHours() * 60 + local.getUTCMinutes()) * 60 + local.getUTCSeconds()) * 1000
      + local.getUTCMilliseconds();
    const dayStart = at - msOfDay;
    const sMs = start * 60 * 60000;
    const eMs = end * 60 * 60000;
    const sameDay = start < end;
    const valid = sMs !== eMs;
    let inHours = false;
    if (valid) inHours = sameDay ? (msOfDay >= sMs && msOfDay < eMs) : (msOfDay >= sMs || msOfDay < eMs);
    // A shift that wraps past midnight belongs to the day it started on.
    const shiftDay = (valid && !sameDay && msOfDay < eMs) ? (day + 6) % 7 : day;
    const offDay = offDays.indexOf(day) >= 0;
    const shiftDayOff = offDays.indexOf(shiftDay) >= 0;
    const onDuty = enabled && valid && inHours && !shiftDayOff;
    let shiftEnd = 0;
    if (onDuty) {
      if (sameDay) shiftEnd = dayStart + eMs;
      else shiftEnd = msOfDay >= sMs ? dayStart + 86400000 + eMs : dayStart + eMs;
    }
    return {
      enabled,
      onDuty,
      date: local.toISOString().slice(0, 10),
      day,
      shiftDay,
      offDay,
      isDutyDay: !offDay,
      startHour: start,
      endHour: end,
      offDays,
      offsetMinutes: offset,
      crossesMidnight: valid && !sameDay,
      shiftEndMs: shiftEnd,
      todayStartMs: dayStart + sMs,
      todayEndMs: dayStart + (sameDay ? eMs : 86400000 + eMs),
      localDayStartMs: dayStart
    };
  }

  // Reads the duty schedule from $env-style strings; every key is optional.
  function dutyFromEnv(env, nowMs) {
    const e = env || {};
    const off = e.EG_DUTY_OFF_DAYS === undefined || String(e.EG_DUTY_OFF_DAYS).trim() === '' ? 'FRI' : e.EG_DUTY_OFF_DAYS;
    return dutyState(nowMs, {
      enabled: e.EG_DUTY_HOURS_ENABLED === undefined ? true : e.EG_DUTY_HOURS_ENABLED,
      start: e.EG_DUTY_HOURS_START,
      end: e.EG_DUTY_HOURS_END,
      offDays: off,
      offsetMinutes: e.EG_QUIET_HOURS_OFFSET_MIN === undefined || String(e.EG_QUIET_HOURS_OFFSET_MIN).trim() === ''
        ? 360 : e.EG_QUIET_HOURS_OFFSET_MIN
    });
  }

  // Evening catch-up: inbound text messages that arrived during a manager
  // shift and were never answered. A message is answered when the manager
  // wrote after it (a `human` row later in the chat) or when the bot sent a
  // reply whose meta points at that message id. A reply to a message that
  // arrived within the inbound debounce window (EG_DEBOUNCE_MS) also counts,
  // because EG · 01 folds such a burst into the same turn. Returns one payload
  // chunk per conversation, combining its unanswered messages into one turn.
  function dutyUnanswered(messages, startMs, endMs, opts) {
    const start = Number(startMs);
    const end = Number(endMs);
    const debounceMs = Number(opts && opts.debounceMs !== undefined ? opts.debounceMs : 3500);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    const rows = (messages || []).filter((r) => r && r.message_id && r.conversation_id
      && String(r.conversation_id).indexOf('__') !== 0);
    const groups = {};
    for (const r of rows) {
      const id = String(r.conversation_id);
      (groups[id] = groups[id] || []).push(r);
    }
    const out = [];
    for (const id of Object.keys(groups)) {
      const list = groups[id].slice().sort((a, b) => {
        const d = Number(a.created_ms || 0) - Number(b.created_ms || 0);
        return d !== 0 ? d : String(a.message_id).localeCompare(String(b.message_id));
      });
      const answered = {};
      const answeredTimes = [];
      for (const m of list) {
        if (m.direction !== 'out') continue;
        const meta = parseJsonObject(m.meta_json, {});
        if (meta.inbound_message_id) answered[String(meta.inbound_message_id)] = true;
      }
      for (const m of list) {
        if (answered[String(m.message_id)]) answeredTimes.push(Number(m.created_ms || 0));
      }
      let lastHumanIndex = -1;
      for (let i = 0; i < list.length; i++) if (list[i].direction === 'human') lastHumanIndex = i;
      const pending = [];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m.direction !== 'in') continue;
        if (String(m.kind || 'text') !== 'text') continue;
        const t = Number(m.created_ms || 0);
        if (t < start || t >= end) continue;
        if (answered[String(m.message_id)]) continue;
        if (lastHumanIndex > i) continue;
        // Same debounce burst as an answered message: EG · 01 already
        // replied to it inside that turn, so it must not be sent again.
        if (answeredTimes.some((x) => x >= t && x - t <= debounceMs)) continue;
        pending.push(m);
      }
      if (!pending.length) continue;
      const texts = pending.map((m) => String(m.body || '').trim()).filter(Boolean);
      if (!texts.length) continue;
      const newest = pending[pending.length - 1];
      out.push({
        chatId: id,
        text: texts.join('\n').slice(0, 8000),
        waId: String(newest.message_id),
        ts: Number(newest.wa_timestamp_ms || newest.created_ms || 0),
        message_ids: pending.map((m) => String(m.message_id))
      });
    }
    return out;
  }

  EG.util = {
    MAX_QUESTIONS_DEFAULT,
    // Global business rule: a lead must be 30 or younger.
    MAX_LEAD_AGE: 30,
    safeEqual, quietHours,
    dutyOffDays, dutyState, dutyFromEnv, dutyUnanswered,
    isBlank, num, int, bool, str, truncate, hash, normalizeText, normalizeKey,
    parseJson, parseJsonObject, asArray, unique, sortBy, clamp, nowMs, iso,
    ageFromDob, digits, escapeRe, percent, first, compactObject, mergeDefined,
    shortId, stableStringify, tokenize, includesAny, formatList
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.util;
})(typeof globalThis !== 'undefined' ? globalThis : this);

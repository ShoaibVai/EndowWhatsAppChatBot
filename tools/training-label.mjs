#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Label WhatsApp chats for bot training.
//
//  Inputs  data/training/raw/chats.json      (WAHA chat list)
//          data/training/raw/messages.jsonl   (one normalised message per line)
//          data/training/llm-labels.json      (LLM second opinion, optional)
//          data/training/labels.manual.json   (human overrides, optional)
//  Outputs data/training/labels.json          (per-chat label + evidence)
//          data/training/labels.csv           (flat sheet for Excel/Sheets)
//          data/training/review.tsv           (one line per chat, for review)
//          data/training/labels-report.md     (counts and needs-review list)
//
//  Labels  colleague | lead | student | other
//          group_colleague | group_student | group_other
//  `sub` is set only for `other`: partner, self, system, vendor, personal,
//        spam, unknown.
//
//  Priority: manual override > LLM label > heuristic.
//  Runs locally. No network.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'training');
const RAW = path.join(DIR, 'raw');
const OUT_LABELS = path.join(DIR, 'labels.json');
const OUT_CSV = path.join(DIR, 'labels.csv');
const OUT_TSV = path.join(DIR, 'review.tsv');
const OUT_REPORT = path.join(DIR, 'labels-report.md');
const LLM_FILE = path.join(DIR, 'llm-labels.json');
const MANUAL_FILE = path.join(DIR, 'labels.manual.json');

const INDIVIDUAL_LABELS = ['colleague', 'lead', 'student', 'other'];
const GROUP_LABELS = ['group_colleague', 'group_student', 'group_other'];
const ALL_LABELS = [...INDIVIDUAL_LABELS, ...GROUP_LABELS];

// ---------------------------------------------------------------------------
//  Signals (English + Banglish + Bangla); used for stats and fallback only.
// ---------------------------------------------------------------------------
const STUDY = [
  /\b(?:korea|korean|south\s*korea|hanseo|silla|chungwoon|chungbuk|sungkyul|kyungsung|eulji|ajou|hansung|bufs|jaeneung|tongmyong|duksung|klp|eap|topik|universit(?:y|ies)|varsity|versity|college|admission|admit|visa|ielts|toefl|pte|duolingo|gpa|cgpa|hsc|ssc|diploma|bachelor|master|masters|phd|intake|semester|scholarship|tuition|embassy|interview|offer|application|apply|applying|passport|transcript|certificate|notary|apostille|mofa|bank\s*statement|solvency|sponsor|enrol|study\s*abroad|abroad|result)\b/i,
  /\b(?:bhorti|bhortir|bhurti|bhurtir|visar|dokument|transkript|porbo|porar|pora|chatro|chhatro|student|universiti)\b/i,
  /(?:কোরিয়া|কোরিয়ার|ভর্তি|ভিসা|আবেদন|পাসপোর্ট|সার্টিফিকেট|ফলাফল|জিপিএ|আইইএলটিএস|ট্রান্সক্রিপ্ট|ইন্টারভিউ|ইউনিভার্সিটি|বিশ্ববিদ্যালয়|ছাত্র|ছাত্রী|স্টুডেন্ট|হ্যানসিও|স্কলারশিপ|টিউশন|দূতাবাস|এপ্লিকেশন|ডকুমেন্ট|মার্কশিট|প্রশংসাপত্র|রেজাল্ট|ইএপি|কেএলপি|সেমিস্টার|ভিসার)/,
];
const DOC = [
  /\b(?:passport|transcript|notary|apostille|mofa|bank\s*statement|solvency|bank\s*balance|sponsor|guardian|marksheet|mark\s*sheet|certificate|application|submit|submitted|submission|embassy|interview|offer\s*letter|admission\s*letter|enrol|semester\s*fee|tuition\s*fee|visa\s*fee|payment|paid|receipt|eap|klp|hanseo|notar|attestation|file\s*open|file\s*processing|document)\b/i,
  /(?:পাসপোর্ট|সার্টিফিকেট|মার্কশিট|ট্রান্সক্রিপ্ট|ন্যোতারি|অ্যাপোস্টিল|ব্যাংক|স্পন্সর|জমা|সাবমিট|দূতাবাস|ইন্টারভিউ|অফার|পেমেন্ট|রিসিট|ফাইল|ডকুমেন্ট|এপ্লিকেশন)/,
];
const PROCESS = [
  /\b(?:passport|transcript|notary|apostille|mofa|bank\s*statement|solvency|sponsor|marksheet|offer\s*letter|admission\s*letter|semester\s*fee|visa\s*fee|receipt|enrolled|enrolment|enrollment|visa\s*approved|visa\s*application|file\s*number|embassy\s*date|interview\s*date|biometric|medical|ticket|airport|orientation|eap\s*class|klp\s*class)\b/i,
  /(?:পাসপোর্ট|ট্রান্সক্রিপ্ট|ন্যোতারি|অ্যাপোস্টিল|ব্যাংক\s*স্টেটমেন্ট|স্পন্সর|মার্কশিট|অফার\s*লেটার|সেমিস্টার\s*ফি|ভিসা\s*ফি|রিসিট|এনরোল|ভিসা\s*অ্যাপ্রুভ|ফাইল\s*নাম্বার|দূতাবাসের\s*তারিখ|বায়োমেট্রিক|মেডিকেল|টিকিট|এয়ারপোর্ট)/,
];
const COLLEAGUE_TEXT = [
  /\b(?:meeting|meet\.google|office|team|salary|attendance|report|invoice|voucher|colleague|boss|manager|branch|shift|duty|schedule|presentation|deck|client|counselor|counsellor|admission\s*team|file\s*(?:e|ta)|google\s*drive|drive\.google|zoom|appointment|b2b|commission)\b/i,
  /(?:মিটিং|অফিস|টিম|বেতন|ছুটি|রিপোর্ট|ইনভয়েস|বিল|শাখা|কাউন্সেলর|ম্যানেজার|হাজিরা|ডিউটি)/,
];
const PARTNER_NAME = /endow|🤝/i;
const INTERNAL_GROUP = /\b(?:team|office|staff|admin|hr|internal|leads?|consultation|discussion|documentation|workflow|update|ad\s*cent(?:er|re)|management)\b/i;
const has = (res, s) => res.some((r) => r.test(s));

// ---------------------------------------------------------------------------
//  Load
// ---------------------------------------------------------------------------
const chatsRaw = JSON.parse(fs.readFileSync(path.join(RAW, 'chats.json'), 'utf8'));
const chats = new Map();
const chatIdOf = (c) => (typeof c.id === 'string' ? c.id : c.id?._serialized || c.id?.id || '');
for (const c of chatsRaw) {
  const id = chatIdOf(c);
  if (!id) continue;
  const lm = c.lastMessage || null;
  chats.set(id, {
    chat_id: id, name: String(c.name || '').trim(), is_group: !!c.isGroup,
    n: 0, n_in: 0, n_out: 0, first_ts: Infinity, last_ts: -Infinity,
    study_hits: 0, doc_hits: 0, process_hits: 0, colleague_hits: 0,
    first_in: '', last_in: '', last_msg_body: String(lm?.body || '').slice(0, 200),
  });
}
const lines = fs.readFileSync(path.join(RAW, 'messages.jsonl'), 'utf8').split('\n').filter(Boolean);
for (const line of lines) {
  let m; try { m = JSON.parse(line); } catch { continue; }
  if (!chats.has(m.chat_id)) {
    chats.set(m.chat_id, {
      chat_id: m.chat_id, name: String(m.chat_name || ''), is_group: !!m.is_group,
      n: 0, n_in: 0, n_out: 0, first_ts: Infinity, last_ts: -Infinity,
      study_hits: 0, doc_hits: 0, process_hits: 0, colleague_hits: 0,
      first_in: '', last_in: '', last_msg_body: '',
    });
  }
  const c = chats.get(m.chat_id);
  c.n++;
  if (m.from_me) c.n_out++; else c.n_in++;
  if (m.ts) { if (m.ts < c.first_ts) c.first_ts = m.ts; if (m.ts > c.last_ts) c.last_ts = m.ts; }
  const t = (m.body || m.caption || m.filename || '').trim();
  if (m.from_me) continue;
  if (t) {
    if (!c.first_in) c.first_in = t.slice(0, 200);
    c.last_in = t.slice(0, 200);
    if (has(STUDY, t)) c.study_hits++;
    if (has(DOC, t)) c.doc_hits++;
    if (has(PROCESS, t)) c.process_hits++;
    if (has(COLLEAGUE_TEXT, t)) c.colleague_hits++;
  }
}

const llm = new Map();
let llmModel = '';
if (fs.existsSync(LLM_FILE)) {
  const j = JSON.parse(fs.readFileSync(LLM_FILE, 'utf8'));
  llmModel = j.model || '';
  for (const r of Object.values(j.results || {})) llm.set(r.chat_id, r);
}
let manual = new Map();
if (fs.existsSync(MANUAL_FILE)) {
  const j = JSON.parse(fs.readFileSync(MANUAL_FILE, 'utf8'));
  manual = new Map(Object.entries(j.chats || j || {}));
}

// ---------------------------------------------------------------------------
//  Heuristic (fallback + group rules)
// ---------------------------------------------------------------------------
function heuristic(c) {
  const flags = [];
  if (!c.n) flags.push('no-messages');
  if (c.name && /^\+?\d[\d\s\-()]+$/.test(c.name)) flags.push('phone-name');

  if (c.is_group) {
    if (INTERNAL_GROUP.test(c.name)) return { label: 'group_colleague', sub: '', conf: 0.7, why: 'internal-sounding group name', flags };
    if (PARTNER_NAME.test(c.name)) return { label: 'group_other', sub: 'partner', conf: 0.8, why: 'partner group name', flags };
    flags.push('review-group');
    return { label: 'group_other', sub: 'unknown', conf: 0.3, why: 'unclassified group', flags };
  }

  if (!c.n) return { label: 'other', sub: 'unknown', conf: 0.2, why: 'no messages', flags: [...flags, 'review'] };

  if (c.colleague_hits >= 3 && c.study_hits <= 2) return { label: 'colleague', sub: '', conf: 0.5, why: `${c.colleague_hits} office-text hits`, flags };
  if (c.process_hits >= 2 || (c.process_hits >= 1 && c.doc_hits >= 3)) return { label: 'student', sub: '', conf: 0.6, why: `study ${c.study_hits}, docs ${c.doc_hits}, process ${c.process_hits}`, flags };
  if (c.study_hits >= 4 && c.n >= 6) return { label: 'student', sub: '', conf: 0.4, why: `engaged study chat`, flags };
  if (c.study_hits >= 1) return { label: 'lead', sub: '', conf: 0.4, why: `study ${c.study_hits}`, flags };
  if (c.first_in || c.n_in > 0) return { label: 'lead', sub: '', conf: 0.3, why: 'inbound only, no study words yet', flags };
  return { label: 'other', sub: 'unknown', conf: 0.2, why: 'no signals', flags: [...flags, 'review'] };
}

// ---------------------------------------------------------------------------
//  Decide
// ---------------------------------------------------------------------------
const labels = [];
const counts = {};
const subCounts = {};
for (const c of chats.values()) {
  const h = heuristic(c);
  let label, sub = '', conf = h.conf, reason = h.why, flags = [...h.flags], note = '', source = 'heuristic';
  const man = manual.get(c.chat_id);
  const lr = llm.get(c.chat_id);
  if (man && man.label) {
    label = man.label; sub = man.sub || ''; conf = 1; reason = 'manual: ' + (man.note || ''); note = man.note || ''; source = 'manual';
  } else if (lr && !c.is_group && INDIVIDUAL_LABELS.includes(lr.label)) {
    label = lr.label; sub = label === 'other' ? (lr.sub || 'unknown') : '';
    if (sub && !['partner', 'self', 'system', 'vendor', 'personal', 'spam', 'unknown'].includes(sub)) sub = 'unknown';
    conf = lr.conf; reason = 'llm: ' + lr.why; source = 'llm';
    if (typeof conf === 'number' && conf < 0.6) flags.push('low-llm');
  } else {
    label = h.label; sub = h.sub || '';
  }
  if (label === 'other' && !sub) sub = 'unknown';
  if ((label === 'other' || label === 'group_other') && sub === 'unknown') flags.push('review');
  if (source !== 'manual' && label === 'colleague') flags.push('check-staff');
  const band = source === 'manual' ? 'manual' : conf >= 0.8 ? 'high' : conf >= 0.6 ? 'medium' : 'low';
  counts[label] = (counts[label] || 0) + 1;
  if (label === 'other' || label === 'group_other') subCounts[`${label}:${sub}`] = (subCounts[`${label}:${sub}`] || 0) + 1;

  labels.push({
    chat_id: c.chat_id, name: c.name, is_group: c.is_group, label, sub,
    confidence: band, conf: Math.round(Number(conf) * 100) / 100, source, reason, note, flags,
    n: c.n, n_in: c.n_in, n_out: c.n_out,
    first_ts: Number.isFinite(c.first_ts) ? c.first_ts : 0,
    last_ts: Number.isFinite(c.last_ts) ? c.last_ts : 0,
    study_hits: c.study_hits, doc_hits: c.doc_hits, process_hits: c.process_hits, colleague_hits: c.colleague_hits,
    first_in: c.first_in,
  });
}

const order = [...INDIVIDUAL_LABELS, ...GROUP_LABELS];
labels.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label) || b.n - a.n || a.name.localeCompare(b.name));

const now = new Date().toISOString();
fs.writeFileSync(OUT_LABELS, JSON.stringify({
  generated_at: now,
  sources: { llm_model: llmModel || null, llm_chats: llm.size, manual_chats: manual.size },
  counts, sub_counts: subCounts, labels,
}, null, 2));

// --- review.tsv (tab-separated; PII lives here and in the CSV) --------------
const clean = (s) => String(s || '').replace(/[\t\r\n]+/g, ' ').slice(0, 140);
const tsv = ['chat_id\tname\tgroup\tlabel\tsub\tconf\tsource\tn\tn_in\tn_out\tstudy\tdoc\tproc\tcolleague\treason\tfirst_in\n'];
for (const r of labels) {
  tsv.push([
    r.chat_id, clean(r.name), r.is_group ? 'y' : 'n', r.label, r.sub || '', r.conf, r.source,
    r.n, r.n_in, r.n_out, r.study_hits, r.doc_hits, r.process_hits, r.colleague_hits, clean(r.reason), clean(r.first_in),
  ].join('\t') + '\n');
}
fs.writeFileSync(OUT_TSV, tsv.join(''));

// --- labels.csv (flat sheet) ------------------------------------------------
const csvEsc = (s) => '"' + String(s ?? '').replace(/"/g, '""').replace(/[\r\n]+/g, ' ') + '"';
const csv = ['chat_id,name,is_group,label,sub,confidence,n_messages,n_in,n_out,first_date,last_date,reason\n'];
for (const r of labels) {
  const d = (ts) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : '');
  csv.push([csvEsc(r.chat_id), csvEsc(r.name), r.is_group ? 'yes' : 'no', r.label, csvEsc(r.sub || ''), r.confidence,
    r.n, r.n_in, r.n_out, d(r.first_ts), d(r.last_ts), csvEsc(r.note || r.reason)].join(',') + '\n');
}
fs.writeFileSync(OUT_CSV, '\ufeff' + csv.join(''));

// --- report -----------------------------------------------------------------
const byLabel = (l, grp) => labels.filter((r) => r.label === l && r.is_group === grp);
const rpt = [];
rpt.push('# Chat labels report');
rpt.push('');
rpt.push(`Generated ${now} from ${chats.size} chats / ${lines.length} messages.`);
rpt.push(`Sources: manual ${manual.size}, LLM ${llmModel || 'n/a'} ${llm.size}, heuristic for the rest.`);
rpt.push('');
rpt.push('| Label | Chats | Messages |');
rpt.push('|---|---:|---:|');
for (const l of order) {
  const rs = labels.filter((r) => r.label === l);
  if (!rs.length) continue;
  rpt.push(`| ${l} | ${rs.length} | ${rs.reduce((s, r) => s + r.n, 0)} |`);
}
rpt.push('');
rpt.push('### "other" breakdown');
rpt.push('');
rpt.push('| sub | Chats |');
rpt.push('|---|---:|');
for (const [k, v] of Object.entries(subCounts).sort((a, b) => b[1] - a[1])) rpt.push(`| ${k.replace(/^group_/, 'group ')} | ${v} |`);
rpt.push('');
rpt.push('## Colleagues (staff)');
for (const r of labels.filter((r) => r.label === 'colleague' || r.label === 'group_colleague').sort((a, b) => b.n - a.n)) {
  rpt.push(`- ${r.is_group ? '[group] ' : ''}${r.name || '(no name)'} — ${r.n} msg — ${r.source} (${r.confidence})`);
}
rpt.push('');
rpt.push('## Partners ("other" / partner)');
for (const r of labels.filter((r) => r.sub === 'partner').sort((a, b) => b.n - a.n)) {
  rpt.push(`- ${r.is_group ? '[group] ' : ''}${r.name || '(no name)'} — ${r.n} msg — ${r.source}`);
}
rpt.push('');
rpt.push('## Needs review');
const review = labels.filter((r) => r.flags.includes('review') || r.flags.includes('low-llm') || r.flags.includes('check-staff'));
if (!review.length) rpt.push('_none_');
for (const r of review) {
  rpt.push(`- [${r.label}${r.sub ? '/' + r.sub : ''}] ${r.is_group ? '[group] ' : ''}${r.name || '(no name)'} — ${r.n} msg — conf ${r.conf} (${r.source}) — ${r.reason} — flags: ${r.flags.join(', ')}`);
}
rpt.push('');
fs.writeFileSync(OUT_REPORT, rpt.join('\n'));

console.log(`chats: ${chats.size}, messages: ${lines.length}`);
for (const l of order) if (counts[l]) console.log(`  ${l.padEnd(16)} ${counts[l]}`);
for (const [k, v] of Object.entries(subCounts).sort((a, b) => b[1] - a[1])) console.log(`    ${k.padEnd(26)} ${v}`);
const rv = labels.filter((r) => r.flags.includes('review') || r.flags.includes('low-llm') || r.flags.includes('check-staff')).length;
console.log(`needs review: ${rv}`);
console.log(`wrote ${['labels.json', 'labels.csv', 'review.tsv', 'labels-report.md'].join(', ')}`);

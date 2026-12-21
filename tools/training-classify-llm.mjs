#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  LLM-assisted chat labelling (independent second opinion for training data).
//
//  Reads   data/training/raw/messages.jsonl + chats.json
//  Calls   the bot's own LLM endpoint (EG_LLM_BASE_URL / EG_LLM_MODEL)
//  Writes  data/training/llm-labels.json
//
//  Usage:
//    node tools/training-classify-llm.mjs --limit 8 --verbose   # small test
//    node tools/training-classify-llm.mjs                       # all individual chats
//
//  Chat text is sent to the same model endpoint the bot already uses for
//  student replies. Nothing is written to WhatsApp or the database.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'training');
const RAW = path.join(DIR, 'raw');
const OUT = path.join(DIR, 'llm-labels.json');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? (args[i + 1] ?? true) : d; };
const flag = (k) => args.includes('--' + k);

const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)
  .filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const BASE = env.EG_LLM_BASE_URL;
const KEY = env.EG_LLM_API_KEY;
const MODEL = env.EG_LLM_MODEL;
if (!BASE || !KEY || !MODEL) { console.error('EG_LLM_* missing in .env'); process.exit(2); }

// --- load chats -------------------------------------------------------------
const chatsRaw = JSON.parse(fs.readFileSync(path.join(RAW, 'chats.json'), 'utf8'));
const chatIdOf = (c) => (typeof c.id === 'string' ? c.id : c.id?._serialized || c.id?.id || '');
const chatMeta = new Map();
for (const c of chatsRaw) {
  const id = chatIdOf(c);
  if (id) chatMeta.set(id, { id, name: String(c.name || '').trim(), is_group: !!c.isGroup });
}
const byChat = new Map();
for (const line of fs.readFileSync(path.join(RAW, 'messages.jsonl'), 'utf8').split('\n')) {
  if (!line) continue;
  let m; try { m = JSON.parse(line); } catch { continue; }
  if (!chatMeta.has(m.chat_id)) chatMeta.set(m.chat_id, { id: m.chat_id, name: m.chat_name || '', is_group: !!m.is_group });
  if (!byChat.has(m.chat_id)) byChat.set(m.chat_id, []);
  byChat.get(m.chat_id).push(m);
}
for (const list of byChat.values()) list.sort((a, b) => (a.ts - b.ts) || String(a.id).localeCompare(String(b.id)));

// --- chat selection ---------------------------------------------------------
const only = opt('only', '');
const limit = Number(opt('limit', 0)) || 0;
let chats = [...chatMeta.values()].filter((c) => !c.is_group && byChat.has(c.id));
if (only) chats = chats.filter((c) => c.id.includes(only) || c.name.toLowerCase().includes(String(only).toLowerCase()));
chats.sort((a, b) => a.name.localeCompare(b.name));
if (limit) chats = chats.slice(0, limit);

// --- digest -----------------------------------------------------------------
const textOf = (m) => {
  const t = (m.body || m.caption || m.filename || '').replace(/\s+/g, ' ').trim();
  if (t) return t;
  return `[${m.type || 'media'}]`;
};
function sample(list, max = 14) {
  const n = list.length;
  if (n <= max) return list.map((m, i) => [m, i]);
  const idx = new Set();
  for (let i = 0; i < 5; i++) idx.add(i);
  for (let i = n - 5; i < n; i++) idx.add(i);
  const mid = max - 10;
  for (let k = 1; k <= mid; k++) idx.add(Math.round((n - 1) * k / (mid + 1)));
  return [...idx].sort((a, b) => a - b).map((i) => [list[i], i]);
}
function digest(c) {
  const list = byChat.get(c.id) || [];
  const first = list[0]?.ts ? new Date(list[0].ts * 1000).toISOString().slice(0, 10) : '?';
  const last = list[list.length - 1]?.ts ? new Date(list[list.length - 1].ts * 1000).toISOString().slice(0, 10) : '?';
  const outCount = list.filter((m) => m.from_me).length;
  const rows = sample(list).map(([m]) => {
    const s = textOf(m).slice(0, 150);
    return (m.from_me ? '  > ' : '  < ') + s;
  });
  return [
    `id=${c.id} name=${JSON.stringify(c.name)} n=${list.length} in=${list.length - outCount} out=${outCount} ${first}..${last}`,
    ...rows,
  ].join('\n');
}

const SYSTEM = `You are labelling WhatsApp chats for a study-abroad consultancy in Bangladesh (Endow Global Education, South Korea focus). The account being read is Nusrat's, a counselor.

For EACH chat choose exactly one label:
- "colleague": an internal staff member/colleague of the agency (counselor, documentation, admissions, marketing, office/HR, B2B team). They may discuss students, documents, leads, office matters, or chat personally. A chat with staff is "colleague" even when it is about students.
- "lead": a prospective student making an enquiry (asking about Korea, universities, admission, visa, IELTS, fees, eligibility, etc.) who has not started an application with the agency yet.
- "student": a current student in process with the agency: sharing their documents/passport/transcripts/bank statement, applying to a university, paying fees, preparing for interview/visa, holding an offer, enrolling, EAP/KLP classes, or asking about their own application/result.
- "other": B2B partner/agent agency (sends students, "amader students ache", commission, partnership), vendor, personal/family, spam, system/notification, or genuinely unclear.

Lines starting with ">" are the account owner's messages, "<" are the contact's messages. Most contacts write Banglish or Bangla; greetings like "Apu", "Assalamu alaikum" are very common student openers.

"sub" is used only for "other": one of partner, self, system, vendor, personal, spam, unknown. Otherwise "".
"conf" is your confidence 0..1. "why" is under 12 words.

Return ONLY a JSON array, one object per chat in the same order, no prose:
[{"i":0,"label":"lead","sub":"","conf":0.8,"why":"asks visa without IELTS"}]`;

async function classify(batch) {
  const user = batch.map((c, i) => `--- CHAT ${i} ---\n${digest(c)}`).join('\n\n');
  const body = {
    model: MODEL, temperature: 0, max_tokens: 8000,
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    let r, text;
    try {
      r = await fetch(BASE + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY, 'x-opencode-session': 'eg-training-label' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(240000),
      });
      text = await r.text();
    } catch (e) {
      console.log(`  attempt ${attempt} network error: ${e.message}`);
      await new Promise((res) => setTimeout(res, 1500 * attempt));
      continue;
    }
    if (!r.ok) {
      console.log(`  attempt ${attempt} HTTP ${r.status}: ${text.slice(0, 200)}`);
      await new Promise((res) => setTimeout(res, 2000 * attempt));
      continue;
    }
    let j;
    try { j = JSON.parse(text); } catch { continue; }
    const content = j?.choices?.[0]?.message?.content || '';
    const m = content.match(/\[[\s\S]*\]/);
    if (!m) { console.log(`  attempt ${attempt}: no JSON in response: ${content.slice(0, 120)}`); continue; }
    let arr;
    try { arr = JSON.parse(m[0]); } catch { console.log(`  attempt ${attempt}: JSON parse failed`); continue; }
    if (!Array.isArray(arr)) continue;
    const good = new Set(['colleague', 'lead', 'student', 'other']);
    const out = [];
    for (const x of arr) {
      if (typeof x?.i !== 'number' || !good.has(x.label)) continue;
      if (!batch[x.i]) continue;
      out.push({
        chat_id: batch[x.i].id, name: batch[x.i].name, label: x.label,
        sub: String(x.sub || ''), conf: Number(x.conf) || 0,
        why: String(x.why || '').slice(0, 90),
      });
    }
    if (out.length >= Math.ceil(batch.length * 0.8)) return out;
    console.log(`  attempt ${attempt}: only ${out.length}/${batch.length} valid rows`);
  }
  return [];
}

const batchSize = Number(opt('batch', 15));
const results = fs.existsSync(OUT) && flag('resume')
  ? (JSON.parse(fs.readFileSync(OUT, 'utf8')).results || {})
  : {};
const done = new Set(Object.keys(results));
const todo = chats.filter((c) => !done.has(c.id));

console.log(`chats: ${chats.length}, already labelled: ${done.size}, to do: ${todo.length}, batch=${batchSize}`);
const t0 = Date.now();
let batchNo = 0;
for (let i = 0; i < todo.length; i += batchSize) {
  const batch = todo.slice(i, i + batchSize);
  batchNo++;
  const rows = await classify(batch);
  for (const r of rows) results[r.chat_id] = r;
  const got = rows.length;
  console.log(`  batch ${batchNo}: ${got}/${batch.length} labelled (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  if (flag('verbose')) for (const r of rows) console.log(`    ${r.label.padEnd(10)} ${String(r.conf.toFixed?.(2) ?? r.conf).padEnd(4)} ${r.name.slice(0, 30).padEnd(30)} ${r.why}`);
  // save after every batch
  fs.writeFileSync(OUT, JSON.stringify({
    generated_at: new Date().toISOString(), model: MODEL,
    prompt_version: 1, results,
  }, null, 2));
}
console.log(`saved ${Object.keys(results).length} labels -> ${path.relative(ROOT, OUT)}`);

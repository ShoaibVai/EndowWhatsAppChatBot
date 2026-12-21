#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Categorise the real Q&A pairs (lead + student chats) with the bot's LLM.
//
//  Reads   data/training/qa-pairs.jsonl
//  Writes  data/training/qa-labelled.jsonl   (pairs + topic + answer_type)
//          data/training/qa-summary.json     (counts per topic / answer type)
//
//  Usage: node tools/training-categorize.mjs [--limit N] [--batch 20] [--resume]
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'training');
const IN = path.join(DIR, 'qa-pairs.jsonl');
const OUT = path.join(DIR, 'qa-labelled.jsonl');
const SUMMARY = path.join(DIR, 'qa-summary.json');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? (args[i + 1] ?? true) : d; };
const flag = (k) => args.includes('--' + k);

const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)
  .filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const BASE = env.EG_LLM_BASE_URL, KEY = env.EG_LLM_API_KEY, MODEL = env.EG_LLM_MODEL;
if (!BASE || !KEY || !MODEL) { console.error('EG_LLM_* missing'); process.exit(2); }

const TOPICS = [
  'eligibility', 'university', 'admission_process', 'documents', 'fees', 'visa',
  'intake_deadline', 'eap_klp', 'english_test', 'bank_finance', 'scholarship',
  'part_time_work', 'accommodation', 'korean_language', 'office_contact',
  'status_update', 'interview', 'refund_cancel', 'trust_legitimacy',
  'transfer_change', 'after_study', 'greeting_other',
];
const ANSWER_TYPES = [
  'direct_answer', 'ask_profile', 'refer_counselor', 'ask_to_call_or_visit',
  'checking_followup', 'clarifying_question', 'no_reply', 'auto_template', 'other',
];

const SYSTEM = `You categorise real WhatsApp Q&A pairs between prospective/current students and a study-abroad consultancy in Bangladesh (Endow Global Education, South Korea focus). Students write in English, Banglish or Bangla.

For EACH item, return:
- "i": the item number given.
- "topic": exactly one of ${TOPICS.join(', ')}.
  eligibility = can I apply with my GPA/score/age/gap/diploma/profile; admission_process = how to apply/steps/forms; documents = required document checklist; fees = costs/tuition/service charge/payment; visa = visa ratio/chance/process/time; intake_deadline = intakes/deadlines; eap_klp = EAP or KLP programme; english_test = IELTS/PTE/TOEFL/without IELTS; bank_finance = bank statement/solvency/sponsor; office_contact = office location/visit/phone/call; status_update = any update/result/file progress; interview = interview prep/date/result; transfer_change = transfer university/major/visa type; trust_legitimacy = is the agency real/official/CEO; after_study = after graduation/career; greeting_other = greeting, small talk, thanks, unclear.
- "answer_type": one of ${ANSWER_TYPES.join(', ')}.
  direct_answer = gave the actual information/decision; ask_profile = asked for profile/DOB/grades/documents details; refer_counselor = said a counsellor will follow up / assigned; ask_to_call_or_visit = asked them to call or come to the office; checking_followup = "I will check / let me check"; clarifying_question = asked a clarifying question instead of answering; no_reply = no answer; auto_template = the answer is clearly a canned automated reply (e.g. "Please share your profile- Date of Birth:...", "I'm assigning a counsellor who will follow up...", notification template); other = none of these.
- "intent": under 10 words describing what the student wants.

Return ONLY a JSON array, no prose:
[{"i":0,"topic":"visa","answer_type":"direct_answer","intent":"asks visa ratio for Chungbuk"}]`;

const all = fs.readFileSync(IN, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const done = flag('resume') && fs.existsSync(OUT)
  ? new Map(fs.readFileSync(OUT, 'utf8').split('\n').filter(Boolean).map((l) => { const j = JSON.parse(l); return [j.chat_id + '|' + j.ts + '|' + j.question, j]; }))
  : new Map();
const todo = all.filter((p) => !done.has(p.chat_id + '|' + p.ts + '|' + p.question));
const limit = Number(opt('limit', 0)) || todo.length;
const batchSize = Number(opt('batch', 20));

function itemText(p, i) {
  const q = p.question.replace(/\s+/g, ' ').slice(0, 300);
  const a = p.answer ? p.answer.replace(/\s+/g, ' ').slice(0, 300) : '(no reply)';
  return `${i}) Q: ${q}\n   A: ${a}`;
}

async function call(batch) {
  const user = batch.map((p, i) => itemText(p, i)).join('\n');
  const body = {
    model: MODEL, temperature: 0, max_tokens: 8000,
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    let r, text;
    try {
      r = await fetch(BASE + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY, 'x-opencode-session': 'eg-training-categorize' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(240000),
      });
      text = await r.text();
    } catch (e) { console.log(`  network err: ${e.message}`); await new Promise((x) => setTimeout(x, 1500 * attempt)); continue; }
    if (!r.ok) { console.log(`  HTTP ${r.status}: ${text.slice(0, 160)}`); await new Promise((x) => setTimeout(x, 2000 * attempt)); continue; }
    let j; try { j = JSON.parse(text); } catch { continue; }
    const content = j?.choices?.[0]?.message?.content || '';
    const m = content.match(/\[[\s\S]*\]/);
    if (!m) { console.log(`  no JSON: ${content.slice(0, 120)}`); continue; }
    let arr; try { arr = JSON.parse(m[0]); } catch { continue; }
    if (!Array.isArray(arr)) continue;
    const out = [];
    for (const x of arr) {
      if (typeof x?.i !== 'number' || !batch[x.i]) continue;
      const t = String(x.topic || ''); const at = String(x.answer_type || '');
      if (!TOPICS.includes(t) || !ANSWER_TYPES.includes(at)) continue;
      const p = batch[x.i];
      out.push({ ...p, topic: t, answer_type: at, intent: String(x.intent || '').slice(0, 80) });
    }
    if (out.length >= Math.ceil(batch.length * 0.8)) return out;
    console.log(`  only ${out.length}/${batch.length} valid`);
  }
  return [];
}

console.log(`pairs: ${all.length}, already labelled: ${done.size}, to do: ${Math.min(todo.length, limit)}`);
const t0 = Date.now();
let n = 0;
for (let i = 0; i < Math.min(todo.length, limit); i += batchSize) {
  const batch = todo.slice(i, i + batchSize);
  const rows = await call(batch);
  for (const r of rows) done.set(r.chat_id + '|' + r.ts + '|' + r.question, r);
  n += batch.length;
  // rewrite the file after every batch so a crash keeps progress
  const merged = [...done.values()].sort((a, b) => a.ts - b.ts);
  fs.writeFileSync(OUT, merged.map((x) => JSON.stringify(x)).join('\n') + '\n');
  console.log(`  batch ${i / batchSize + 1}: ${rows.length}/${batch.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

const labelled = [...done.values()];
const tCount = {}, aCount = {};
for (const r of labelled) { tCount[r.topic] = (tCount[r.topic] || 0) + 1; aCount[r.answer_type] = (aCount[r.answer_type] || 0) + 1; }
const summary = { generated_at: new Date().toISOString(), model: MODEL, total: labelled.length, topics: tCount, answer_types: aCount };
fs.writeFileSync(SUMMARY, JSON.stringify(summary, null, 2));
console.log('topics:', Object.entries(tCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(', '));
console.log('answer types:', Object.entries(aCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(', '));

#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Extract question -> answer pairs from lead + student chats.
//
//  Reads   data/training/labels.json + data/training/raw/messages.jsonl
//  Writes  data/training/qa-pairs.jsonl   (one pair per question-like inbound)
//          data/training/qa-stats.json    (coverage numbers)
//
//  "Answer" = the next text message(s) from the account after the question,
//  until the next inbound message (or 24 h). Read-only, local only.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'training');
const RAW = path.join(DIR, 'raw');
const require = createRequire(import.meta.url);
require(path.join(ROOT, 'lib', 'util.cjs'));
const kb = require(path.join(ROOT, 'lib', 'kb.cjs'));

const labels = JSON.parse(fs.readFileSync(path.join(DIR, 'labels.json'), 'utf8')).labels;
const target = new Map(labels.filter((r) => r.label === 'lead' || r.label === 'student').map((r) => [r.chat_id, r]));

// question-like: explicit ? or Bangla/Banglish question words
const QUESTION = /(\?|؟|\b(?:ki|kii|kivabe|kibhabe|kmn|kemon|kothay|koi|koto|kobe|keno|kano|possible|parbo|parbe|paoa|jabe|ache|hobe|hoy|lagbe|lage|dorkar|chai|chaichilam|chay|bolen|bolben|janaben|janten|diben|kon|konta|kontar|kono|tahole|tahle|valo|bhalo|kotha|kb?or|korbo|kormu|kormo|korte)\b|কি|কী|কিভাবে|কেমন|কোথায়|কবে|কত|কেন|পারবো|যাবে|আছে|হবে|হয়|লাগবে|লাগে|দরকার|চাই|বলবেন|জানাবেন|দিবেন|কোন|কোনটা|ভালো|কিভাবে|করবো|করব)/i;

function textOf(m) {
  return (m.body || m.caption || m.filename || '').replace(/\s+/g, ' ').trim();
}
const isQuestion = (t) => t.length >= 3 && QUESTION.test(t);

const byChat = new Map();
for (const line of fs.readFileSync(path.join(RAW, 'messages.jsonl'), 'utf8').split('\n')) {
  if (!line) continue;
  let m; try { m = JSON.parse(line); } catch { continue; }
  if (!target.has(m.chat_id)) continue;
  if (!byChat.has(m.chat_id)) byChat.set(m.chat_id, []);
  byChat.get(m.chat_id).push(m);
}

const pairs = [];
const answeredStats = { answered: 0, unanswered: 0 };
let kbHits = 0;
const kbCounts = {};
const DAY = 86400;

for (const [cid, list] of byChat) {
  list.sort((a, b) => a.ts - b.ts || String(a.id).localeCompare(String(b.id)));
  const lab = target.get(cid);
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.from_me) continue;
    const q = textOf(m);
    if (!isQuestion(q)) continue;

    let a = '';
    let aMsgs = 0;
    for (let j = i + 1; j < list.length; j++) {
      const n = list[j];
      if (n.ts - m.ts > DAY) break;
      if (!n.from_me) break; // next inbound ends the answer
      const t = textOf(n);
      if (t) { a += (a ? '\n' : '') + t; aMsgs++; if (aMsgs >= 3) break; }
    }
    const topics = kb.detectTopics(q, 2);
    if (topics.length) { kbHits++; for (const t of topics) kbCounts[t] = (kbCounts[t] || 0) + 1; }
    if (a) answeredStats.answered++; else answeredStats.unanswered++;

    pairs.push({
      chat_id: cid, name: lab.name, chat_label: lab.label,
      ts: m.ts, date: new Date(m.ts * 1000).toISOString().slice(0, 10),
      question: q.slice(0, 600), answer: a.slice(0, 1200),
      answered: !!a, kb_topics: topics,
    });
  }
}

fs.writeFileSync(path.join(DIR, 'qa-pairs.jsonl'), pairs.map((p) => JSON.stringify(p)).join('\n') + '\n');
const stats = {
  generated_at: new Date().toISOString(),
  lead_student_chats: target.size,
  pairs: pairs.length,
  ...answeredStats,
  kb_matched: kbHits,
  kb_coverage_pct: +(100 * kbHits / Math.max(1, pairs.length)).toFixed(1),
  kb_topics: Object.entries(kbCounts).sort((a, b) => b[1] - a[1]),
};
fs.writeFileSync(path.join(DIR, 'qa-stats.json'), JSON.stringify(stats, null, 2));
console.log(JSON.stringify({ ...stats, kb_topics: undefined }, null, 1));
console.log('top kb topics:', stats.kb_topics.slice(0, 22).map(([k, v]) => `${k}:${v}`).join(', '));

// console sample for a first read
const rand = (arr, n) => arr.slice().sort(() => Math.random() - 0.5).slice(0, n);
console.log('\n--- sample pairs ---');
for (const p of rand(pairs.filter((x) => x.answered), 22)) {
  console.log('\nQ:', p.question.slice(0, 110));
  console.log('A:', p.answer.slice(0, 200).replace(/\n/g, ' | '));
}

#!/usr/bin/env node
// View a chat transcript from the training export (local, read-only).
//   node tools/training-show.mjs <name|chat-id substring> [--turns 40] [--full]
//   node tools/training-show.mjs --label other --limit 5
//   node tools/training-show.mjs --search "assalamu"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'training');
const RAW = path.join(DIR, 'raw');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? (args[i + 1] ?? true) : d; };
const flag = (k) => args.includes('--' + k);
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['verbose', 'full'].includes(args[i - 1])));

const labelsJ = fs.existsSync(path.join(DIR, 'labels.json')) ? JSON.parse(fs.readFileSync(path.join(DIR, 'labels.json'), 'utf8')) : { labels: [] };
const labels = new Map(labelsJ.labels.map((l) => [l.chat_id, l]));

const lines = fs.readFileSync(path.join(RAW, 'messages.jsonl'), 'utf8').split('\n').filter(Boolean);
const byChat = new Map();
for (const line of lines) {
  let m; try { m = JSON.parse(line); } catch { continue; }
  if (!byChat.has(m.chat_id)) byChat.set(m.chat_id, []);
  byChat.get(m.chat_id).push(m);
}
for (const l of byChat.values()) l.sort((a, b) => a.ts - b.ts);

const fmtTs = (ts) => new Date(ts * 1000).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const textOf = (m) => (m.body || m.caption || m.filename || '').replace(/\s+/g, ' ').trim();
const one = (m) => {
  const t = m.type || '?';
  const body = textOf(m) || (t === 'ptt' || t === 'audio' ? '[voice]' : `[${t}]`);
  const quoted = m.quoted && m.quoted.body ? ` (reply to: "${String(m.quoted.body).slice(0, 50)}")` : '';
  return (m.from_me ? '> ' : '< ') + body + quoted;
};

function showChat(cid) {
  const lab = labels.get(cid) || {};
  const msgs = byChat.get(cid) || [];
  console.log(`\n=== ${lab.name || msgs[0]?.chat_name || cid} | ${lab.label || '?'} (${lab.confidence || '?'}) | n=${lab.n ?? msgs.length} in=${lab.n_in} out=${lab.n_out} | ${cid}`);
  console.log(`    reason: ${lab.reason || '-'}`);
  const turns = Number(opt('turns', 40));
  const full = flag('full');
  const slice = flag('head') ? msgs.slice(0, turns) : msgs.slice(-turns);
  for (const m of slice) {
    console.log(`    ${fmtTs(m.ts)} ${one(m).slice(0, full ? 2000 : 100)}`);
  }
}

if (opt('label')) {
  const lab = String(opt('label'));
  const lim = Number(opt('limit', 5));
  const rs = labelsJ.labels.filter((l) => l.label === lab).sort((a, b) => b.n - a.n).slice(0, lim * 4);
  const want = flag('group') ? rs.filter((r) => r.is_group) : rs.filter((r) => !r.is_group);
  for (const r of want.slice(0, lim)) showChat(r.chat_id);
} else if (opt('search')) {
  const q = String(opt('search')).toLowerCase();
  const lim = Number(opt('limit', 5));
  let shown = 0;
  for (const [cid, msgs] of byChat) {
    if (msgs.some((m) => textOf(m).toLowerCase().includes(q))) {
      showChat(cid); if (++shown >= lim) break;
    }
  }
} else if (pos.length) {
  const q = String(pos[0]).toLowerCase();
  const hits = [...labels.values()].filter((l) => l.chat_id.toLowerCase().includes(q) || (l.name || '').toLowerCase().includes(q));
  for (const l of hits.slice(0, Number(opt('limit', 3)))) showChat(l.chat_id);
  if (!hits.length) console.log('no chat matched', pos[0]);
} else {
  console.log('usage: training-show.mjs <name|id substring> | --label <label> --limit N [--group] | --search <text>');
}

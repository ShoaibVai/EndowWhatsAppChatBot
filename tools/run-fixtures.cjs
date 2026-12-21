// Round runner. Default: local pure harness. --live drives the real n8n webhooks.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { EG, createWorld, createSession, handle, seedReturning } = require('./harness/pipeline.cjs');
const { checkFixture } = require('./harness/check.cjs');
const { scoreFixture } = require('./harness/score.cjs');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const LIVE = args.includes('--live');
const roundArg = args.find((a) => /^--round=/.test(a));
const onlyArg = args.find((a) => /^--only=/.test(a));
const only = onlyArg ? onlyArg.split('=')[1].split(',') : null;

function nextRound() {
  const dir = path.join(ROOT, 'tests', 'transcripts');
  if (!fs.existsSync(dir)) return 1;
  const rounds = fs.readdirSync(dir).filter((d) => /^round_\d+$/.test(d)).map((d) => Number(d.split('_')[1]));
  return rounds.length ? Math.max.apply(null, rounds) + 1 : 1;
}
const ROUND = roundArg ? Number(roundArg.split('=')[1]) : nextRound();
const ROUND_DIR = path.join(ROOT, 'tests', 'transcripts', 'round_' + ROUND);
const REPORT = path.join(ROOT, 'tests', 'reports', 'round_' + ROUND + '.md');
fs.mkdirSync(ROUND_DIR, { recursive: true });
fs.mkdirSync(path.dirname(REPORT), { recursive: true });

const fixtures = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'leads.json'), 'utf8')).fixtures
  .filter((f) => !only || only.indexOf(f.id) > -1);

// ---------------------------------------------------------------- live mode
function sh(cmd, cmdArgs) {
  return execFileSync(cmd, cmdArgs, { encoding: 'utf8' });
}
function psql(sql) {
  return sh('docker', ['exec', 'edubot-postgres-1', 'psql', '-U', 'edubot', '-d', 'n8n', '-t', '-A', '-F', '\t', '-c', sql]);
}
const TABLES = {
  messages: { id: 'KgcuA59g8JzeGPPY', cols: ['conversation_id'] },
  students: { id: '9mpN7oCUhE5D7utM', cols: ['student_id'] },
  conversations: { id: 'nWwZtXiW3HGIDbRs', cols: ['conversation_id'] },
  assignments: { id: 'bK5TGM737IeGftZR', cols: ['conversation_id', 'student_id'] }
};
function resetChat(chatId) {
  const safe = chatId.replace(/'/g, "''");
  for (const t of Object.values(TABLES)) {
    for (const col of t.cols) {
      psql('delete from "data_table_user_' + t.id + '" where ' + col + ' = \'' + safe + '\';');
    }
  }
}
function readTranscript(chatId) {
  const out = psql('select direction, replace(replace(body, chr(10), \'<NL>\'), chr(9), \' \'), ai_mode, status, coalesce(meta_json, \'\') from "data_table_user_' + TABLES.messages.id + '" where conversation_id = \'' + chatId.replace(/'/g, "''") + '\' order by created_ms asc;');
  return out.trim().split('\n').filter(Boolean).map((line) => {
    const parts = line.split('\t');
    return { direction: parts[0], body: String(parts[1] || '').split('<NL>').join('\n'), ai_mode: parts[2], status: parts[3], meta: parts[4] || '' };
  });
}
function token() {
  const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  const m = env.match(/^WEBHOOK_SHARED_SECRET=(.*)$/m);
  return m ? m[1].trim() : '';
}

async function fetchJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-EG-Token': token() },
    body: JSON.stringify(body)
  });
  return res.json().catch(() => ({}));
}

async function runLive(fixture, index) {
  const chatId = fixture.phone + '@c.us';
  resetChat(chatId);
  const messages = (fixture.seedText ? [fixture.seedText] : []).concat(fixture.messages);

  const now = Date.now();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const text = typeof m === 'string' ? m : m.text;
    const kind = typeof m === 'string' ? 'text' : (m.kind || 'text');
    const body = {
      chatId,
      text,
      kind,
      waId: 'wamid.' + fixture.phone + '.' + (index + 1) + '.' + (i + 1),
      ts: now + i * 60000
    };
    await fetchJson('http://localhost:5678/webhook/eg-orchestrator', body);
    await new Promise((r) => setTimeout(r, 400));
  }
  const rows = readTranscript(chatId);
  const transcript = [];
  let seenOut = false;
  for (const r of rows) {
    if (r.direction === 'in') {
      transcript.push({ role: 'user', text: r.body, kind: 'text' });
    } else if (r.direction === 'out') {
      let meta = {};
      try { meta = JSON.parse(r.meta || '{}'); } catch (e) { meta = {}; }
      const isSummary = r.body.indexOf('•') > -1 || /^Okay\s*[—-]\s*here/i.test(r.body);
      transcript.push({
        role: 'bot', text: r.body, isSummary: isSummary, isFirst: !seenOut,
        stateAt: Array.isArray(meta.lead_fields) ? meta.lead_fields : [],
        action: isSummary ? 'final' : 'ask', guard: (meta.guard && meta.guard.violations || []).map((v) => v.code)
      });
      seenOut = true;
    }
  }

  const srow = psql('select coalesce(flags_json, \'\') from "data_table_user_' + TABLES.conversations.id + '" where conversation_id = \'' + chatId + '\' limit 1;').trim();
  let flags = {};
  try { flags = JSON.parse(srow || '{}'); } catch (e) { flags = {}; }
  const state = (flags.lead && flags.lead.fields) ? flags.lead : { fields: {} };
  const student = psql('select coalesce(nullif(assigned_counselor_id, \'\'), \'-\'), coalesce(nullif(full_name, \'\'), \'-\'), coalesce(nullif(eligibility_status, \'\'), \'-\'), coalesce(nullif(target_program, \'\'), \'-\') from "data_table_user_' + TABLES.students.id + '" where student_id = \'' + chatId + '\' limit 1;').replace(/\r?\n$/, '');
  const cols = student.split('\t').map((v) => (v === '-' ? '' : v));
  const counselorId = cols[0] || '';
  const counselors = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'counselors.seed.json'), 'utf8'));
  const counselor = counselors.find((c) => c.counselor_id === counselorId);
  const session = {
    transcript,
    state: { fields: state.fields || {}, confirm_disabled: state.confirm_disabled === true },
    warnings: [],
    assignment: counselor ? { counselorName: counselor.name, counselorId: counselor.counselor_id } : (counselorId ? { counselorName: counselorId, counselorId: counselorId } : null),
    handoff: !!counselorId || transcript.some((t) => t.role === 'bot' && /counselor/i.test(t.text)),
    eligibility: cols[2] ? { category: cols[2] } : null
  };
  return { session, rows };
}

// --------------------------------------------------------------- local mode
function runLocal(fixture) {
  const world = createWorld();
  const session = createSession(fixture.phone + '@c.us', world);
  if (fixture.seedText) seedReturning(session, fixture.seedText, world, fixture.seedHoursAgo || 24);
  for (let i = 0; i < fixture.messages.length; i++) {
    const m = fixture.messages[i];
    const msg = typeof m === 'string' ? { text: m } : m;
    handle(session, world, msg, i);
  }
  return { session, world };
}

function transcriptMarkdown(fixture, session, check, score) {
  const lines = [];
  lines.push('# ' + fixture.id + ' — ' + fixture.title);
  lines.push('');
  lines.push('**Score:** ' + score.total + '/10  ·  repetition ' + score.scores.repetition + ' · naturalness ' + score.scores.naturalness + ' · efficiency ' + score.scores.efficiency + ' · warmth ' + score.scores.warmth);
  lines.push('');
  if (check.violations.length) {
    lines.push('**Automated violations:**');
    for (const v of check.violations) lines.push('- `' + v.code + '` ' + (v.detail || ''));
    lines.push('');
  } else {
    lines.push('**Automated violations:** none');
    lines.push('');
  }
  lines.push('## Transcript');
  lines.push('');
  for (const m of session.transcript) {
    if (m.role === 'user') lines.push('**Student:** ' + (m.text || (m.kind === 'media' ? '[voice note]' : '') ));
    else lines.push('**Bot:**\n\n' + String(m.text).split('\n').map((l) => '> ' + l).join('\n'));
    lines.push('');
  }
  return lines.join('\n');
}

(async function main() {
  const results = [];
  for (let i = 0; i < fixtures.length; i++) {
    const f = fixtures[i];
    let session;
    let check;
    let score;
    if (LIVE) {
      const r = await runLive(f, i);
      session = r.session;
      // Live: reconstruct per-message state is not possible; run structural checks only.
      check = checkFixture(f, session);
      score = scoreFixture(f, session, check);
    } else {
      const r = runLocal(f);
      session = r.session;
      check = checkFixture(f, session);
      score = scoreFixture(f, session, check);
    }
    fs.writeFileSync(path.join(ROUND_DIR, f.id + '.md'), transcriptMarkdown(f, session, check, score));
    fs.writeFileSync(path.join(ROUND_DIR, f.id + '.json'), JSON.stringify({ fixture: f, transcript: session.transcript, check, score }, null, 2));
    results.push({ id: f.id, title: f.title, check, score, session });
    process.stdout.write((score.pass ? 'PASS ' : 'FAIL ') + f.id.padEnd(24) + String(score.total).padStart(4) + '  rep ' + score.scores.repetition + ' nat ' + score.scores.naturalness + ' eff ' + score.scores.efficiency + ' warm ' + score.scores.warmth + (check.violations.length ? '  VIOL ' + check.violations.map((v) => v.code).join(',') : '') + '\n');
  }

  const avg = Math.round((results.reduce((a, r) => a + r.score.total, 0) / results.length) * 100) / 100;
  const violations = results.reduce((a, r) => a + r.check.violations.length, 0);
  const failing = results.filter((r) => !r.score.pass);
  const pass = failing.length === 0 && avg >= 8.5 && violations === 0;

  // previous round comparison: a previously passing fixture may not drop below 8
  let regressions = [];
  const prev = ROUND - 1;
  const prevReport = path.join(ROOT, 'tests', 'reports', 'round_' + prev + '.md');
  if (fs.existsSync(prevReport)) {
    const text = fs.readFileSync(prevReport, 'utf8');
    for (const r of results) {
      const re = new RegExp('\\| ' + r.id + ' \\|[^\\n]*\\|\\s*([0-9.]+)\\s*\\|?');
      const m = text.match(re);
      if (m && Number(m[1]) >= 8 && r.score.total < 8) regressions.push(r.id + ' (' + m[1] + ' -> ' + r.score.total + ')');
    }
  }

  const header = [
    '# Round ' + ROUND + ' — ' + (LIVE ? 'live n8n' : 'local harness'),
    '',
    '**Average:** ' + avg + '/10  ·  **Violations:** ' + violations + '  ·  **Fixtures:** ' + results.length + '  ·  **Pass:** ' + (pass && regressions.length === 0 ? 'YES' : 'NO'),
    '',
    '| Fixture | Rep | Nat | Eff | Warm | Total | Violations |',
    '|---|---|---|---|---|---|---|'
  ];
  for (const r of results) {
    header.push('| ' + r.id + ' | ' + r.score.scores.repetition + ' | ' + r.score.scores.naturalness + ' | ' + r.score.scores.efficiency + ' | ' + r.score.scores.warmth + ' | ' + r.score.total + ' | ' + (r.check.violations.map((v) => v.code).join(', ') || '—') + ' |');
  }
  header.push('');
  header.push('## Per-fixture critique');
  header.push('');
  for (const r of results) {
    const bits = [];
    if (r.check.violations.length) bits.push('Automated checks failed: ' + r.check.violations.map((v) => '`' + v.code + '`').join(', ') + '.');
    if (r.score.quotes.length) {
      bits.push('Lines that cost points: ' + r.score.quotes.slice(0, 3).map((q) => '“' + String(q.text || '').replace(/\n/g, ' / ').slice(0, 140) + '” (' + q.why + ')').join('; ') + '.');
    }
    if (r.score.notes.length) bits.push(r.score.notes.join('; ') + '.');
    if (r.score.caps.length) bits.push('Capped at ' + r.score.caps.map((c) => c.cap + ' (' + c.why + ')').join(', ') + '.');
    if (!bits.length) bits.push('Clean: no re-asks, no forbidden phrasing, one summary, clear counselor handoff.');
    header.push('### ' + r.id + ' — ' + r.score.total + '/10');
    header.push('');
    header.push(bits.join(' '));
    header.push('');
  }
  header.push('## What changed this round');
  header.push('');
  header.push(process.env.EG_ROUND_NOTES || '—');
  header.push('');
  fs.writeFileSync(REPORT, header.join('\n'));

  console.log('\nROUND ' + ROUND + (LIVE ? ' (live)' : ' (local)') + '  avg ' + avg + '  violations ' + violations + '  ' + (pass && !regressions.length ? 'PASS' : 'FAIL'));
  if (regressions.length) console.log('REGRESSIONS: ' + regressions.join(', '));
  if (failing.length) console.log('Below bar: ' + failing.map((r) => r.id + '=' + r.score.total).join(', '));
  console.log('Report: ' + path.relative(ROOT, REPORT));
  process.exit(pass && !regressions.length ? 0 : 1);
})();

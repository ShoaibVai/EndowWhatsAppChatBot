// Rubric scorer — a harsh 20-year-old applicant on WhatsApp.
// Weights: repetition 30, naturalness 30, efficiency 20, warmth/clarity 20.
'use strict';
const { EG } = require('./pipeline.cjs');

const O = EG.outbound;
const L = EG.leadstate;

const TEMPLATE_MARKERS = [
  /please help me with/i, /here'?s what i have so far/i, /to check your options/i,
  /i'?ve recorded/i, /is this correct/i, /kindly/i, /dear student/i,
  /thank you for (sharing|confirming|your patience)/i, /please share/i,
  /i hope this (helps|message finds you)/i, /as an ai/i
];

function jaccard(a, b) {
  const A = new Set(O.norm(a).split(' ').filter((w) => w.length > 3));
  const B = new Set(O.norm(b).split(' ').filter((w) => w.length > 3));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function clamp(n) {
  return Math.max(1, Math.min(10, Math.round(n * 10) / 10));
}

function scoreFixture(fixture, session, check) {
  const bots = session.transcript.filter((m) => m.role === 'bot');
  const users = session.transcript.filter((m) => m.role === 'user');
  const exp = fixture.expect || {};
  const violations = check.violations || [];
  const quotes = [];
  const notes = [];

  // ---------------------------------------------------------- repetition 30
  let repetition = 10;
  const reasks = violations.filter((v) => v.code.indexOf('reask:') === 0);
  for (const v of reasks) {
    repetition -= 3;
    quotes.push({ dimension: 'repetition', text: bots[v.index] ? bots[v.index].text : v.detail, why: 'asked again for something already given (' + v.code + ')' });
  }
  let sameOpener = 0;
  let nearDup = 0;
  for (let i = 1; i < bots.length; i++) {
    if (O.openerOf(bots[i].text) === O.openerOf(bots[i - 1].text)) {
      sameOpener++;
      repetition -= 1.5;
      quotes.push({ dimension: 'repetition', text: bots[i].text, why: 'same opener as the previous message' });
    }
    if (jaccard(bots[i].text, bots[i - 1].text) > 0.75) {
      nearDup++;
      repetition -= 2;
      quotes.push({ dimension: 'repetition', text: bots[i].text, why: 'near-duplicate of the previous message' });
    }
  }
  if (check.summaries > 1) {
    repetition -= 3;
    const extra = bots.filter((b) => b.isSummary).slice(1)[0];
    if (extra) quotes.push({ dimension: 'repetition', text: extra.text, why: 'replayed the summary instead of continuing' });
  }
  if (check.confirmations > 0) {
    repetition -= 4 * check.confirmations;
    quotes.push({ dimension: 'repetition', text: 'confirmation sentence', why: 'asked the user to confirm something' });
  }
  repetition = clamp(repetition);

  // --------------------------------------------------------- naturalness 30
  let naturalness = 9;
  const greetings = violations.filter((v) => v.code === 'greeting_after_first');
  for (const v of greetings) {
    naturalness -= 3;
    quotes.push({ dimension: 'naturalness', text: bots[v.index] ? bots[v.index].text : v.detail, why: '"Hi <Name>" after the first message' });
  }
  const thanks = violations.filter((v) => v.code.indexOf('thanks') === 0);
  for (const v of thanks) {
    naturalness -= 2;
    quotes.push({ dimension: 'naturalness', text: bots[v.index] ? bots[v.index].text : v.detail, why: 'thank-you used as filler' });
  }
  for (const b of bots) {
    for (const re of TEMPLATE_MARKERS) {
      if (re.test(b.text)) {
        naturalness -= 2;
        quotes.push({ dimension: 'naturalness', text: b.text, why: 'template phrasing: ' + re.source });
        break;
      }
    }
    if (/^(good question|great question|thanks for sharing)\b/i.test(b.text)) {
      naturalness -= 1;
      quotes.push({ dimension: 'naturalness', text: b.text, why: 'generic filler opener' });
    }
  }
  const openers = new Set(bots.map((b) => O.openerOf(b.text)));
  if (bots.length >= 5 && openers.size <= 2) {
    naturalness -= 2;
    quotes.push({ dimension: 'naturalness', text: bots[bots.length - 1].text, why: 'almost every message opens the same way' });
  }
  const sharedGrades = users.some((u) => /\b(gpa|cgpa|4\.|3\.|ielts|hsc|ssc)\b/i.test(String(u.text)));
  const gradeTokens = [];
  for (const u of users) {
    const m = String(u.text).match(/\b(\d\.\d{1,2})\b/g);
    if (m) for (const x of m) if (gradeTokens.indexOf(x) < 0) gradeTokens.push(x);
  }
  const reacted = bots.some((b) => /\b(is strong|solid result|comfortably|noted —|thik ache|bhalo result)\b/i.test(String(b.text))
    || gradeTokens.some((g) => String(b.text).indexOf(g) > -1));
  if (sharedGrades && !reacted) {
    naturalness -= 2;
    notes.push('no specific reaction when the student shared grades');
  }
  naturalness = clamp(naturalness);

  // ---------------------------------------------------------- efficiency 20
  let efficiency = 10;
  const waste = reasks.length + sameOpener + nearDup;
  efficiency -= 1.5 * waste;
  const filler = bots.filter((b) => !b.isSummary && !/\?/.test(b.text) && b.action !== 'human' && b.action !== 'media').length;
  if (filler > 1) efficiency -= 0.5 * (filler - 1);
  if ((exp.final || exp.handoff) && !session.handoff) efficiency -= 4;
  if (exp.maxBotTurns && bots.length > exp.maxBotTurns) efficiency -= 2;
  if (bots.length > users.length + 1) efficiency -= 1;
  efficiency = clamp(efficiency);

  // ------------------------------------------------------- warmth/clarity 20
  let warmth = 7;
  const last = bots[bots.length - 1];
  const clearNext = last && (session.assignment && session.assignment.counselorName
    ? (String(last.text).indexOf(session.assignment.counselorName) > -1 || session.handoff === true)
    : /counselor/i.test(String(last.text)));
  if (clearNext) warmth += 2;
  if (reacted) warmth += 1;
  if (!session.handoff && (exp.final || exp.handoff)) {
    warmth -= 3;
    quotes.push({ dimension: 'warmth', text: last ? last.text : '', why: 'no clear next step or counselor handoff' });
  }
  const missingTopics = violations.filter((v) => v.code.indexOf('topic_not_answered:') === 0);
  for (const v of missingTopics) {
    warmth -= 2;
    quotes.push({ dimension: 'warmth', text: '', why: 'did not answer the student question: ' + v.code.split(':')[1] });
  }
  if (last && /one moment|something went wrong|temporary issue/i.test(last.text)) {
    warmth -= 2;
    quotes.push({ dimension: 'warmth', text: last.text, why: 'dead-end error message' });
  }
  warmth = clamp(warmth);

  // ------------------------------------------------------------------ caps
  const caps = [];
  const dataWrong = violations.some((v) => /^wrong_/.test(v.code));
  if (dataWrong) caps.push({ cap: 7, why: 'collected data incorrect' });
  if (violations.some((v) => v.code === 'wrong_level')) caps.push({ cap: 5, why: 'wrong programme level' });
  if (missingTopics.length) caps.push({ cap: 7, why: 'messy/off-topic input handled poorly' });
  if ((exp.counselor || exp.final || exp.handoff) && !session.handoff) caps.push({ cap: 6, why: 'no counselor handoff' });
  if (violations.length) caps.push({ cap: 6.5, why: 'automated violation(s): ' + violations.map((v) => v.code).join(', ') });

  const weighted = repetition * 0.3 + naturalness * 0.3 + efficiency * 0.2 + warmth * 0.2;
  let total = weighted;
  for (const c of caps) total = Math.min(total, c.cap);
  total = Math.round(total * 10) / 10;

  const floorFail = [repetition, naturalness, efficiency, warmth].some((x) => x < 7);
  const pass = total >= 8 && violations.length === 0 && !floorFail;

  return {
    scores: { repetition, naturalness, efficiency, warmth },
    weighted: Math.round(weighted * 10) / 10,
    total,
    caps,
    quotes: quotes.slice(0, 8),
    notes,
    floorFail,
    pass
  };
}

module.exports = { scoreFixture, jaccard };

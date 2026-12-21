// Local end-to-end conversation harness.
// Mirrors EG · 02 Orchestrator + EG · 04/05 + EG · 06 wiring without n8n, using
// the SAME pure modules the workflows inject. Used for fast rounds; --live uses
// the real n8n webhooks and the real DB.
'use strict';
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'lib', 'util.cjs'));
require(path.join(ROOT, 'lib', 'profile.cjs'));
require(path.join(ROOT, 'lib', 'state.cjs'));
require(path.join(ROOT, 'lib', 'spam.cjs'));
require(path.join(ROOT, 'lib', 'contracts.cjs'));
require(path.join(ROOT, 'lib', 'templates.cjs'));
require(path.join(ROOT, 'lib', 'eligibility.cjs'));
require(path.join(ROOT, 'lib', 'assignment.cjs'));
require(path.join(ROOT, 'lib', 'leadstate.cjs'));
require(path.join(ROOT, 'lib', 'voice.cjs'));
require(path.join(ROOT, 'lib', 'outbound.cjs'));
require(path.join(ROOT, 'lib', 'engine.cjs'));

const EG = globalThis.EG;
const fs = require('node:fs');

function loadData(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', name), 'utf8'));
}

function createWorld(opts) {
  const o = opts || {};
  return {
    requirements: o.requirements || loadData('requirements.seed.json'),
    programs: o.programs || loadData('programs.seed.json'),
    counselors: o.counselors || loadData('counselors.seed.json'),
    assignments: [],
    now: o.now || Date.parse('2026-11-24T09:00:00Z')
  };
}

function findProgram(world, student) {
  const id = student.target_program;
  return world.programs.find((p) => p.program_id === id) || { program_id: id, name: id, active: true, min_age: null, max_age: null };
}

function createSession(chatId, world) {
  return {
    chatId: chatId,
    state: EG.leadstate.empty(world.now),
    student: EG.profile.defaultStudent(chatId, world.now),
    conv: {
      conversation_id: chatId,
      last_inbound_message_id: '',
      last_activity_ms: 0,
      recent_outbound: [],
      flags_json: {},
      language: 'en'
    },
    transcript: [],
    warnings: [],
    assignment: null,
    eligibility: null
  };
}

function messageId(chatId, index) {
  return 'wamid.' + String(chatId).replace(/[^0-9]/g, '') + '.' + index;
}

function handle(session, world, msg, index) {
  const text = String(msg.text || '');
  const kind = msg.kind || 'text';
  const now = world.now + index * 60000;
  const previousLast = Number(session.conv.last_activity_ms || 0);
  const isFirst = !session.conv.last_inbound_message_id || (now - previousLast > 8 * 60 * 60 * 1000);

  session.transcript.push({ role: 'user', text: text, kind: kind, at: now });

  const jev = EG.contracts.fallbackDecisions({ message: text, conversation: session.conv });
  const extraction = msg.extraction || {};
  const ex = {
    fields: extraction.fields || {},
    language: extraction.language || jev.language || session.conv.language || '',
    intent: extraction.intent || jev.intent || '',
    asksForHuman: extraction.asksForHuman === true,
    corrections: extraction.corrections || []
  };

  const stateKeysBefore = Object.keys(session.state.fields || {}).filter(function (k) { return EG.leadstate.hasValue(session.state, k); });
  const turn = EG.engine.runTurn({
    state: session.state,
    text: text,
    kind: kind,
    extraction: ex,
    jev: jev,
    isFirst: isFirst,
    chatId: session.chatId,
    now: now,
    pending: session.state.pending,
    conversationLanguage: session.conv.language,
    counselorName: session.assignment ? session.assignment.counselorName : '',
    needsPhone: String(process.env.EG_ASK_PHONE || 'true') !== 'false'
  });

  let state = turn.state;
  let student = EG.leadstate.toStudent(session.student, state);
  let reply = Object.assign({}, turn.reply);
  let eligibility = session.eligibility;
  let assignment = session.assignment;

  if (turn.action === 'final') {
    const program = findProgram(world, student);
    eligibility = EG.eligibility.evaluate({
      student: student,
      program: program,
      requirements: world.requirements,
      nowMs: now
    });
    const asg = EG.assignment.assignForStudent({
      student: student,
      counselors: world.counselors,
      assignments: world.assignments,
      program: student.target_program,
      conversationId: session.chatId,
      nowMs: now,
      slaHours: 4
    });
    if (asg.action === 'assign' && asg.assignment) {
      const counselor = asg.counselor || {};
      assignment = { counselorId: counselor.counselor_id, counselorName: counselor.name, program: student.target_program };
      world.assignments.push(asg.assignment);
      student.assigned_counselor_id = counselor.counselor_id || '';
      student.assignment_status = 'assigned';
    } else if (asg.assignment) {
      world.assignments.push(asg.assignment);
      student.assignment_status = 'queued';
      assignment = { counselorId: '', counselorName: '', program: student.target_program };
    }
    student.eligibility_status = eligibility.category;
    student.eligibility_json = JSON.stringify(eligibility);
    reply = EG.voice.composeFinal(state, {
      language: turn.language,
      counselorName: assignment ? assignment.counselorName : '',
      eligibilityCategory: eligibility.category
    });
    reply.isSummary = true;
    reply.kind = 'final';
    if (turn.topic) {
      const ans = EG.voice.composeAnswer(state, turn.topic, null, { language: turn.language });
      reply.text = ans.text + '\n' + reply.text;
      reply.opener = EG.voice.openerOf(reply.text);
    }
  }

  // ---- outbound guard with up to two regenerations -------------------------
  const history = session.conv.recent_outbound.slice(-4);
  let guard = EG.outbound.validate({
    text: reply.text,
    state: state,
    history: history,
    isFirst: isFirst,
    name: student.full_name || '',
    language: turn.language,
    isSummary: reply.isSummary === true,
    maxChars: 420,
    maxQuestions: 1,
    thanksBudget: 1,
    thanksEarned: false
  });
  let attempts = 0;
  const original = guard.violations.map((v) => v.code);
  while (!guard.ok && attempts < 2) {
    attempts++;
    const next = reply.isSummary
      ? EG.voice.composeFinal(state, { language: turn.language, counselorName: assignment ? assignment.counselorName : '', eligibilityCategory: eligibility ? eligibility.category : '' })
      : EG.voice.regenerate({ kind: 'ask', state: state, q: EG.leadstate.nextQuestion(state) || { field: 'intake' }, opts: { language: turn.language, seed: session.chatId + '|' + attempts, attempt: attempts, ack: '' } }, guard.violations);
    reply.text = next.text;
    reply.opener = next.opener;
    guard = EG.outbound.validate({
      text: reply.text, state: state, history: history, isFirst: isFirst,
      name: student.full_name || '', language: turn.language, isSummary: reply.isSummary === true,
      maxChars: 420, maxQuestions: 1, thanksBudget: 1, thanksEarned: false
    });
  }
  if (!guard.ok) {
    session.warnings.push('unrepaired:' + guard.violations.map((v) => v.code).join(','));
    const fb = EG.voice.safeFallback(state, { language: turn.language });
    reply.text = fb.text;
    guard = EG.outbound.validate({ text: reply.text, state: state, history: history, isFirst: isFirst, language: turn.language, maxChars: 420, maxQuestions: 1 });
  }
  if (attempts > 0) session.warnings.push('guard_repairs:' + attempts + ':' + original.join(','));

  session.state = state;
  session.student = student;
  session.conv.last_inbound_message_id = messageId(session.chatId, index);
  session.conv.last_activity_ms = now;
  session.conv.language = turn.language;
  session.conv.flags_json = Object.assign({}, session.conv.flags_json, { lead: state });
  session.conv.recent_outbound.push(reply.text);
  session.conv.recent_outbound = session.conv.recent_outbound.slice(-8);
  if (reply.isSummary) session.summarySent = true;
  if (turn.action === 'final' || turn.action === 'human') session.handoff = true;
  session.assignment = assignment;
  session.eligibility = eligibility;
  session.action = turn.action;

  session.transcript.push({
    role: 'bot',
    text: reply.text,
    action: turn.action,
    isSummary: reply.isSummary === true,
    field: reply.field || '',
    isFirst: isFirst,
    stateBefore: stateKeysBefore,
    stateAt: Object.keys(state.fields || {}).filter(function (k) { return EG.leadstate.hasValue(state, k); }),
    guard: guard.violations.map((v) => v.code)
  });
  return { turn: turn, reply: reply, guard: guard };
}

function seedReturning(session, text, world, hoursAgo) {
  const parsed = EG.leadstate.parseText(text);
  const applied = EG.leadstate.apply(session.state, parsed.candidates, { text: text });
  session.state = applied.state;
  session.state.summary_sent = true;
  session.state.handoff = true;
  session.student = EG.leadstate.toStudent(session.student, session.state);
  session.conv.last_inbound_message_id = 'wamid.previous';
  session.conv.last_activity_ms = world.now - hoursAgo * 3600000;
  session.conv.flags_json = { lead: session.state };
  session.summarySent = true;
  session.handoff = true;
  return session;
}

module.exports = { EG, createWorld, createSession, handle, seedReturning, findProgram, loadData };

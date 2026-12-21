// Automated transcript checks. Any failure fails the fixture regardless of score.
'use strict';
const { EG } = require('./pipeline.cjs');

const O = EG.outbound;
const L = EG.leadstate;

function botMessages(session) {
  return session.transcript.filter((m) => m.role === 'bot');
}

function valuesOf(stateFields, key) {
  return stateFields && stateFields.indexOf(key) > -1;
}

function checkFixture(fixture, session) {
  const bots = botMessages(session);
  const violations = [];
  const add = (code, detail, index) => violations.push({ code, detail, index: index === undefined ? -1 : index });

  let thanks = 0;
  let confirmations = 0;
  let previousText = '';
  let previousOpener = '';
  let summaries = 0;

  for (let i = 0; i < bots.length; i++) {
    const b = bots[i];
    const text = String(b.text || '');
    const state = { fields: {}, thanks_used: thanks, confirmations: confirmations, confirm_disabled: session.state.confirm_disabled };

    // forbidden phrases
    const forbidden = O.matchesForbidden(text).filter((x) => x !== '__reconfirm__');
    if (forbidden.length) add('forbidden_phrase', forbidden.join(', '), i);

    // re-confirmation
    if (O.CONFIRM_RE.test(text)) {
      confirmations++;
      if (confirmations > 1) add('confirmation_twice', text.slice(0, 80), i);
      if (session.state.confirm_disabled) add('confirmation_after_optout', text.slice(0, 80), i);
    }

    // re-ask: any field question where the value already existed when asked
    for (const ask of O.askedFieldsIn(text)) {
      if (valuesOf(b.stateBefore || b.stateAt, ask.field)) add('reask:' + ask.field, ask.sentence, i);
    }

    // greeting by name after the first message
    if (!b.isFirst && /^(hi|hello|hey|dear|assalam|salam|good morning|good afternoon|good evening)\b/i.test(text.trim())) {
      add('greeting_after_first', text.split(/[\n.!?]/)[0], i);
    }

    // thanks budget
    const t = O.thanksCount(text);
    thanks += t;
    if (thanks > 1) add('thanks_overflow', text.slice(0, 80), i);

    // length
    const sentences = O.sentencesOf(text).filter((s) => /\w|[\u0980-\u09ff]/.test(s));
    if (!b.isSummary && sentences.length > 3) add('too_long', sentences.length + ' sentences: ' + text.slice(0, 80), i);
    if (!b.isSummary && text.length > 420) add('too_long_chars', text.length + ' chars', i);
    if (!b.isSummary && (text.match(/\?/g) || []).length > 1) add('too_many_questions', text.slice(0, 80), i);

    // repetition
    if (previousText && O.norm(previousText) === O.norm(text)) add('duplicate_message', text.slice(0, 80), i);
    if (previousOpener && O.openerOf(text) === previousOpener) add('same_opener', O.openerOf(text), i);

    if (b.isSummary || text.indexOf('•') > -1) summaries++;
    if (summaries > 1) add('summary_replay', text.slice(0, 80), i);

    // language
    if (fixture.language === 'bn' && !/[\u0980-\u09ff]/.test(text)) add('language_mismatch', text.slice(0, 60), i);

    previousText = text;
    previousOpener = O.openerOf(text);
  }

  // ---- collected data ------------------------------------------------
  const state = session.state;
  const exp = fixture.expect || {};
  if (exp.level && L.levelOf(state) !== exp.level) add('wrong_level', 'expected ' + exp.level + ', got ' + L.levelOf(state));
  if (exp.field && L.rawValue(state, 'programme_field') !== exp.field) add('wrong_field', 'expected ' + exp.field + ', got ' + L.rawValue(state, 'programme_field'));
  if (exp.country && L.rawValue(state, 'country') !== exp.country) add('wrong_country', 'expected ' + exp.country + ', got ' + L.rawValue(state, 'country'));
  if (exp.intake && L.rawValue(state, 'intake') !== exp.intake) add('wrong_intake', 'expected ' + exp.intake + ', got ' + L.rawValue(state, 'intake'));
  if (exp.english) {
    const lang = L.rawValue(state, 'language');
    const got = lang ? String(lang.test) : '';
    if (got.toLowerCase() !== String(exp.english).toLowerCase()) add('wrong_english', 'expected ' + exp.english + ', got ' + got);
  }
  for (const key of ['hsc', 'ssc', 'bachelor', 'masters']) {
    if (exp[key] !== undefined) {
      const rec = L.rawValue(state, key);
      if (!rec || Math.abs(Number(rec.gpa) - Number(exp[key])) > 0.001) add('wrong_' + key, 'expected GPA ' + exp[key] + ', got ' + (rec && rec.gpa));
    }
  }
  if (exp.hscYear) {
    const rec = L.rawValue(state, 'hsc');
    if (!rec || rec.year !== exp.hscYear) add('wrong_hsc_year', 'expected ' + exp.hscYear + ', got ' + (rec && rec.year));
  }
  if (exp.confirmDisabled && state.confirm_disabled !== true) add('confirm_not_disabled', 'state.confirm_disabled is not true');

  // ---- flow -----------------------------------------------------------
  const last = bots.length ? bots[bots.length - 1] : null;
  if ((exp.final || exp.handoff) && !session.handoff) add('no_handoff', 'conversation ended without counselor handoff');
  if (exp.final && last && !(last.isSummary || last.action === 'final' || last.action === 'human')) add('no_final_summary', 'last bot message was not the summary');
  if (exp.counselor && !(session.assignment && session.assignment.counselorName)) add('no_counselor', 'no counselor assigned');
  if (exp.maxBotTurns && bots.length > exp.maxBotTurns) add('too_many_bot_turns', bots.length + ' > ' + exp.maxBotTurns);
  if (exp.eligibility && !(session.eligibility && session.eligibility.category === exp.eligibility)) {
    add('wrong_eligibility', 'expected ' + exp.eligibility + ', got ' + (session.eligibility && session.eligibility.category));
  }
  if (exp.noSummaryReplay && summaries > 1) add('summary_replay', summaries + ' summaries');
  if (exp.answeredTopics) {
    const joined = bots.map((b) => String(b.text || '').toLowerCase()).join('\n');
    const keywords = {
      fees: ['tuition', 'fee', 'cost', 'figure'],
      visa: ['visa', 'd-2'],
      scholarship: ['scholarship', 'merit', 'funding'],
      deadline: ['deadline', 'closes', 'close'],
      university: ['university', 'shortlist', 'choose']
    };
    for (const topic of exp.answeredTopics) {
      const words = keywords[topic] || [topic];
      if (!words.some((w) => joined.indexOf(w) > -1)) add('topic_not_answered:' + topic, 'no bot message addressed ' + topic);
    }
  }

  return { violations, bots: bots.length, thanks, confirmations, summaries };
}

module.exports = { checkFixture, botMessages };

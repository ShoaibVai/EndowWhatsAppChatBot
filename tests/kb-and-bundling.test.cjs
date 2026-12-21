// ============================================================================
//  Endow Global Education — 50-Q&A Knowledge Base, Max-3 Bundled Questions,
//  Missed/Unparsed Delta Re-Ask, and Orchestrator Pre-Parse Gating Tests
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/kb.cjs');
require('../lib/greeting.cjs');
require('../lib/state.cjs');
require('../lib/spam.cjs');
require('../lib/contracts.cjs');
require('../lib/templates.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
require('../lib/outbound.cjs');
require('../lib/engine.cjs');

const EG = globalThis.EG;
const KB = EG.kb;
const L = EG.leadstate;
const V = EG.voice;
const O = EG.outbound;
const E = EG.engine;

const NOW = 1700000000000;

test('KB: every entry in all 3 languages passes outbound forbidden/script guards', () => {
  assert.ok(KB.KB_ENTRIES.length >= 30, 'expected comprehensive 50-Q&A topic coverage');
  for (const entry of KB.KB_ENTRIES) {
    for (const lang of ['bn', 'banglish', 'en']) {
      for (const compact of [false, true]) {
        if (entry.closingOnly && compact) continue;
        const text = KB.answerFor(entry.id, lang, { compact });
        assert.ok(text && text.length > 10, `${entry.id}/${lang} empty`);
        assert.deepEqual(O.matchesForbidden(text), [], `${entry.id}/${lang} forbidden: ${text}`);
        if (lang === 'bn') assert.ok(/[\u0980-\u09FF]/.test(text), `${entry.id}/bn missing Bengali script`);
        if (lang === 'banglish') assert.ok(!/[\u0980-\u09FF]/.test(text), `${entry.id}/banglish leaked Bengali script: ${text}`);
        const v = O.validate({ text, state: L.empty(NOW), history: [], language: lang });
        assert.equal(v.ok, true, `${entry.id}/${lang} (compact=${compact}) failed guard: ${JSON.stringify(v.violations)}\n${text}`);
      }
    }
  }
});

test('KB: mandatory policy boundaries (no 100% guarantee, 95% ratio caveats, office, fake docs)', () => {
  // Q16 & Q23: 100% visa guarantee refusal + Embassy authority
  assert.equal(KB.detectTopic('আপনারা কি ১০০% ভিসা গ্যারান্টি দেন?'), 'visa_guarantee');
  const gBn = KB.answerFor('visa_guarantee', 'bn');
  assert.match(gBn, /Embassy/);
  assert.match(gBn, /১০০%\s*ভিসা\s*গ্যারান্টি\s*বলা\s*ঠিক\s*হবে\s*না/);

  // Q21: ~95% South Korea internal visa ratio with mandatory caveats
  assert.equal(KB.detectTopic('আপনাদের ভিসা সাকসেস রেট কত?'), 'visa_ratio_95');
  const rEn = KB.answerFor('visa_ratio_95', 'en');
  assert.match(rEn, /95%/);
  assert.match(rEn, /not a personal|varies/i);

  // Q4: Shyamoli Square 8th floor office
  assert.equal(KB.detectTopic('Apnader office kothay?'), 'office_location');
  assert.match(KB.answerFor('office_location', 'banglish'), /Shyamoli Square.*8th floor/i);

  // Q6: ~2,000 students + South Korea office
  assert.equal(KB.detectTopic('আপনাদের মাধ্যমে এখন পর্যন্ত কতজন বিদেশে গিয়েছে?'), 'track_record');
  assert.match(KB.answerFor('track_record', 'bn'), /২,০০০/);
  assert.match(KB.answerFor('track_record', 'bn'), /South Korea/);

  // Q44: Fake documents ethical refusal
  assert.equal(KB.detectTopic('আপনারা কি ভুয়া ডকুমেন্ট বানিয়ে দেন?'), 'fake_documents');
  assert.match(KB.answerFor('fake_documents', 'en'), /never|must never/i);
});

test('KB: composite 2-question message answers both topics concisely within reply guard', () => {
  const topics = KB.detectTopics('Apnara ki 100% visa guarantee den? Ar apnader office kothay?', 2);
  assert.deepEqual(topics, ['visa_guarantee', 'office_location']);

  const out = E.runTurn({
    text: 'Assalamu Alaikum, apnara ki 100% visa guarantee den? Ar office kothay?',
    isFirst: true,
    chatId: '8801711000001@c.us',
    now: NOW
  });
  assert.equal(out.language, 'banglish');
  assert.ok(!/[\u0980-\u09FF]/.test(out.reply.text), 'pure Latin Banglish: ' + out.reply.text);
  assert.match(out.reply.text, /Wa alaikum assalam/i);
  assert.match(out.reply.text, /100% visa guarantee/i);
  assert.match(out.reply.text, /Shyamoli Square/i);
  const v = O.validate({ text: out.reply.text, state: out.state, isFirst: true, language: 'banglish', history: [] });
  assert.equal(v.ok, true, JSON.stringify(v.violations) + '\n' + out.reply.text);
});

test('Bundled flow: max-3 related items per turn + unparsed DOB delta re-ask with format hint', () => {
  // Turn 1: Banglish greeting
  let t1 = E.runTurn({
    text: 'Assalamu Alaikum, South Korea study bishoye jante chai.',
    isFirst: true,
    chatId: '8801711000002@c.us',
    now: NOW
  });
  assert.equal(t1.action, 'warmup');
  assert.equal(t1.language, 'banglish');
  assert.ok(!/[\u0980-\u09FF]/.test(t1.reply.text), t1.reply.text);

  // Turn 2: User asks a general South Korea without-IELTS question -> KB answer + Bundle 1 (programme_level + last_education)
  let t2 = E.runTurn({
    state: t1.state,
    text: 'South Korea te IELTS chara apply korar sujog ache?',
    isFirst: false,
    conversationLanguage: t1.language,
    chatId: '8801711000002@c.us',
    now: NOW + 10000
  });
  assert.equal(t2.action, 'ask');
  assert.deepEqual(t2.reply.fields, ['programme_level', 'last_education']);
  assert.ok(!t2.reply.text.includes('•'), 'natural prose, not a bulleted form: ' + t2.reply.text);

  // Turn 3: User answers Bundle 1 ("EAP korte chai. HSC 2024, GPA 4.50.") -> Bundle 2 (language, name, dob)
  let t3 = E.runTurn({
    state: t2.state,
    text: 'EAP korte chai. HSC 2024, GPA 4.50.',
    isFirst: false,
    conversationLanguage: t2.language,
    chatId: '8801711000002@c.us',
    now: NOW + 20000
  });
  assert.equal(t3.state.fields.programme_level.value, 'EAP');
  assert.equal(t3.state.fields.last_education.value, 'HSC');
  assert.equal(t3.state.fields.hsc.value.gpa, 4.5);
  assert.equal(t3.state.fields.hsc.value.year, 2024);
  assert.equal(t3.action, 'ask');
  assert.deepEqual(t3.reply.fields, ['language', 'name', 'dob']);

  // Turn 4: User answers 2 of 3 items, but gives unparseable DOB ("jonmo May mashe" - no day/year)
  let t4 = E.runTurn({
    state: t3.state,
    text: 'IELTS nai, MOI ache. Amar naam Zarin Tasnim, jonmo May mashe.',
    isFirst: false,
    conversationLanguage: t3.language,
    chatId: '8801711000002@c.us',
    now: NOW + 30000
  });
  assert.equal(t4.state.fields.language.value.test, 'MOI');
  assert.equal(t4.state.fields.name.value, 'Zarin Tasnim');
  assert.equal(L.hasValue(t4.state, 'dob'), false);
  assert.equal(t4.action, 'ask');
  // Re-asks ONLY the missed/unparsed dob field with format example!
  assert.deepEqual(t4.reply.fields, ['dob']);
  assert.match(t4.reply.text, /12 May 2002|din, mash o bochor/i);

  // Turn 5: User supplies full DOB -> profile complete, summary & handoff!
  let t5 = E.runTurn({
    state: t4.state,
    text: '14 May 2005',
    isFirst: false,
    conversationLanguage: t4.language,
    chatId: '8801711000002@c.us',
    now: NOW + 40000
  });
  assert.equal(t5.action, 'final');
  assert.equal(t5.state.fields.dob.value, '2005-05-14');
  const student = L.toStudent({ student_id: 's1' }, t5.state);
  assert.equal(student.target_program, 'EAP', 'target_program populated for eligibility engine');
});

test('Turn-1 fast-track: academic facts + study-gap question on Turn 1 skips empty warmup', () => {
  const out = E.runTurn({
    text: 'আসসালামু আলাইকুম, আমি HSC ২০২২-এ ৪.২৫ পেয়েছি। স্টাডি গ্যাপ থাকলে কি কোরিয়ায় যাওয়া যাবে?',
    isFirst: true,
    chatId: '8801711000003@c.us',
    now: NOW
  });
  assert.equal(out.language, 'bn');
  assert.equal(out.action, 'ask');
  assert.equal(out.state.fields.last_education.value, 'HSC');
  assert.equal(out.state.fields.hsc.value.year, 2022);
  assert.equal(out.state.fields.hsc.value.gpa, 4.25);
  assert.match(out.reply.text, /ওয়ালাইকুম আসসালাম/);
  assert.match(out.reply.text, /স্টাডি গ্যাপ/);
  // Must ask remaining items without re-asking HSC
  assert.ok(out.reply.fields.indexOf('hsc') < 0);
  assert.ok(out.reply.fields.indexOf('last_education') < 0);
  assert.ok(out.reply.fields.length <= 3);
  const v = O.validate({ text: out.reply.text, state: out.state, isFirst: true, language: 'bn', history: [] });
  assert.equal(v.ok, true, JSON.stringify(v.violations) + '\n' + out.reply.text);
});

test('KB Q49 soft/browsing lead & Rule 6 polite non-pushy exit', () => {
  // Soft lead ("just exploring, not applying right now") asks ONLY gentle EAP vs KLP interest, not full 3-question form
  const warm = E.runTurn({ text: 'হ্যালো', isFirst: true, chatId: '8801711000004@c.us', now: NOW });
  const soft = E.runTurn({
    state: warm.state,
    text: 'আমি শুধু তথ্য জানতে চাই, এখনই আবেদন করব না।',
    isFirst: false,
    conversationLanguage: 'bn',
    chatId: '8801711000004@c.us',
    now: NOW + 5000
  });
  assert.equal(soft.state.soft_lead, true);
  assert.deepEqual(soft.reply.fields, ['programme_level']);
  assert.match(soft.reply.text, /EAP|KLP/);

  // Once level is mentioned while still browsing, soft_lead offers zero-pressure optional check
  const soft2 = E.runTurn({
    state: soft.state,
    text: 'EAP প্রোগ্রামটা কী?',
    isFirst: false,
    conversationLanguage: 'bn',
    chatId: '8801711000004@c.us',
    now: NOW + 7000
  });
  assert.equal(soft2.action, 'answer');
  assert.equal(soft2.state.pending, null);

  // Rule 6: Polite exit ("আচ্ছা ধন্যবাদ, আমি পরে জানাব।") closes warmly with zero intake questions
  const close = E.runTurn({
    state: soft2.state,
    text: 'আচ্ছা ধন্যবাদ, আমি পরে জানাব।',
    isFirst: false,
    conversationLanguage: 'bn',
    chatId: '8801711000004@c.us',
    now: NOW + 10000
  });
  assert.equal(close.action, 'answer');
  assert.equal(close.state.pending, null);
  assert.doesNotMatch(close.reply.text, /\?/);
  assert.match(close.reply.text, /শ্যামলী স্কয়ার/);
});

test('Orchestrator Pre-Parse gates EG · 03 LLM extraction accurately', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'eg-02-orchestrator.json'), 'utf8'));
  const preParseCode = wf.nodes.find((n) => n.name === 'Pre-Parse').parameters.jsCode;

  function runPreParse(text, opts) {
    const o = opts || {};
    const spamCheckOut = {
      init: { chatId: '8801700000000@c.us', text, kind: o.kind || 'user', waId: 'w1', now: NOW },
      conv: {
        language: o.language || '',
        last_question_keys: o.pendingKeys || [],
        flags_json: o.state ? { lead: o.state } : {}
      },
      student: o.student || {}
    };
    const sandbox = {
      $env: Object.assign({ EG_LLM_BASE_URL: 'http://llm:8000', EG_EXTRACT_LLM_ENABLED: 'true' }, o.env || {}),
      $: (name) => ({ first: () => ({ json: name === 'Spam Check' ? spamCheckOut : {} }) }),
      console
    };
    vm.createContext(sandbox);
    return vm.runInContext('(function(){\n' + preParseCode + '\n})()', sandbox)[0].json;
  }

  // 1. Pure greeting skips LLM
  const g = runPreParse('Assalamu Alaikum');
  assert.equal(g.needsLlm, false);
  assert.equal(g.skipReason, 'greeting_or_ack');

  // 2. KB FAQ with "100%" skips LLM
  const faq = runPreParse('Apnara ki 100% visa guarantee den? Office kothay?');
  assert.equal(faq.needsLlm, false);
  assert.equal(faq.skipReason, 'kb_faq_only');

  // 3. Media without caption skips LLM
  const media = runPreParse('', { kind: 'media' });
  assert.equal(media.needsLlm, false);
  assert.equal(media.skipReason, 'media_no_caption');

  // 4. Pending bundle answered cleanly deterministically skips LLM
  let st = L.empty(NOW);
  st.pending = { fields: ['programme_level', 'last_education'], field: 'programme_level', prompt_key: 'edu_snapshot' };
  const cleanAns = runPreParse('EAP korte chai, HSC 2024 GPA 4.50', { state: st, pendingKeys: ['programme_level', 'last_education'] });
  assert.equal(cleanAns.needsLlm, false);
  assert.equal(cleanAns.skipReason, 'pending_matched_deterministically');

  // 5. Partial/ambiguous freeform paragraph calls LLM when configured
  let st2 = L.empty(NOW);
  st2.pending = { fields: ['language', 'name', 'dob'], field: 'language', prompt_key: 'final_details' };
  const freeform = runPreParse('I completed an English medium curriculum abroad and my birth date was fifteenth August two thousand four', { state: st2, pendingKeys: ['language', 'name', 'dob'] });
  assert.equal(freeform.needsLlm, true);
  assert.ok(freeform.extractReq && Array.isArray(freeform.extractReq.preParsed.candidates));
});

test('Regression: one-word Assalamualaikum never becomes student name & Turn 1 uses warm greeting templates', () => {
  const templates = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'templates.seed.json'), 'utf8'));
  const t1 = E.runTurn({
    text: 'Assalamualaikum',
    isFirst: true,
    chatId: '212296123023556@lid',
    now: NOW,
    questionTemplates: templates
  });
  assert.equal(t1.action, 'warmup');
  assert.equal(t1.language, 'banglish');
  assert.equal(L.hasValue(t1.state, 'name'), false, 'Assalamualaikum must never be parsed as name');
  assert.match(t1.reply.template_id, /^tpl_greeting_religious_banglish_/);
  assert.match(t1.reply.text, /Personalised counselling for South Korea/i);

  // English Turn 1 warmup includes exact requested line
  const en1 = E.runTurn({
    text: 'Hello',
    isFirst: true,
    chatId: '8801711000099@c.us',
    now: NOW,
    questionTemplates: templates
  });
  assert.equal(en1.action, 'warmup');
  assert.match(en1.reply.text, /Personalised counselling for South Korea — from university selection to the day your visa clears\./);

  // fromStudent with Postgres/Data-Table null columns must not invent empty education records
  const rebuilt = L.fromStudent({
    student_id: 's_null',
    full_name: '',
    ssc_year: null, ssc_gpa: null, ssc_scale: null,
    hsc_year: null, hsc_gpa: null, hsc_scale: null,
    bachelor_year: null, bachelor_gpa: null, bachelor_scale: null
  });
  assert.equal(Object.keys(rebuilt.fields).length, 0);
});

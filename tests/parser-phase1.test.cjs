// ============================================================================
//  Phase 1 parser regression corpus (~100 anonymised lead messages) +
//  observability, ask-limit, and EG-02/EG-03 workflow wiring checks.
// ============================================================================
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../lib/util.cjs');
require('../lib/profile.cjs');
require('../lib/state.cjs');
require('../lib/spam.cjs');
require('../lib/contracts.cjs');
require('../lib/templates.cjs');
require('../lib/leadstate.cjs');
require('../lib/voice.cjs');
require('../lib/outbound.cjs');
require('../lib/engine.cjs');

const EG = globalThis.EG;
const L = EG.leadstate;
const E = EG.engine;
const P = EG.profile;

function byField(cands) {
  const m = {};
  for (const c of cands || []) {
    if (c && c.field && m[c.field] === undefined) m[c.field] = c;
  }
  return m;
}

// 100 anonymised real-style lead messages with expected field-by-field parses.
const CORPUS = [
  // --- 1..15: Education + 2-digit years + Bengali education ---
  { id: 1, text: 'HSC 2022, GPA 4.83', expect: { hsc: { year: 2022, gpa: 4.83, scale: 5 }, last_education: 'HSC' } },
  { id: 2, text: 'HSC 22, GPA 4.83', expect: { hsc: { year: 2022, gpa: 4.83, scale: 5 }, last_education: 'HSC' } },
  { id: 3, text: 'SSC 20, GPA 4.72/5', expect: { ssc: { year: 2020, gpa: 4.72, scale: 5 }, last_education: 'SSC' } },
  { id: 4, text: 'HSC 2021 GPA 4.50 out of 5', expect: { hsc: { year: 2021, gpa: 4.5, scale: 5 }, last_education: 'HSC' } },
  { id: 5, text: 'এইচএসসি ২০২২, জিপিএ ৪.৮৩', expect: { hsc: { year: 2022, gpa: 4.83, scale: 5 }, last_education: 'HSC' } },
  { id: 6, text: 'এসএসসি ২০২০, জিপিএ ৫.০০', expect: { ssc: { year: 2020, gpa: 5, scale: 5 }, last_education: 'SSC' } },
  { id: 7, text: 'আমি ২০২১ সালে এইচএসসি পাশ করেছি, জিপিএ ৪.৬৭', expect: { hsc: { year: 2021, gpa: 4.67, scale: 5 }, last_education: 'HSC' } },
  { id: 8, text: 'ডিপ্লোমা ২০২৩ সিজিপিএ ৩.৫০/৪', expect: { diploma: { year: 2023, gpa: 3.5, scale: 4 }, last_education: 'DIPLOMA' } },
  { id: 9, text: 'পলিটেকনিক ২০২২, সিজিপিএ ৩.৪০', expect: { diploma: { year: 2022, gpa: 3.4, scale: 4 }, last_education: 'DIPLOMA' } },
  { id: 10, text: 'স্নাতক ২০২২ সিজিপিএ ৩.৬৫/৪', expect: { bachelor: { year: 2022, gpa: 3.65, scale: 4 }, last_education: 'BACHELORS' } },
  { id: 11, text: 'স্নাতকোত্তর ২০২৩ সিজিপিএ ৩.৮০/৪', expect: { masters: { year: 2023, gpa: 3.8, scale: 4 }, last_education: 'MASTERS' } },
  { id: 12, text: 'A-level 2023, GPA 4.2/5', expect: { hsc: { year: 2023, gpa: 4.2, scale: 5 }, last_education: 'HSC' } },
  { id: 13, text: 'O-level 2020, GPA 4.5/5', expect: { ssc: { year: 2020, gpa: 4.5, scale: 5 }, last_education: 'SSC' } },
  { id: 14, text: 'HSC 2021 4.8/5, SSC 2019 4.9/5', expect: { hsc: { year: 2021, gpa: 4.8, scale: 5 }, ssc: { year: 2019, gpa: 4.9, scale: 5 }, last_education: 'HSC' } },
  { id: 15, text: 'Bachelor 2022 CGPA 3.45/4, HSC 2018 4.5/5', expect: { bachelor: { year: 2022, gpa: 3.45, scale: 4 }, hsc: { year: 2018, gpa: 4.5, scale: 5 }, last_education: 'BACHELORS' } },

  // --- 16..28: Completed degree vs target level ---
  { id: 16, text: 'graduated in 2021 with BSc in CSE', expect: { last_education: 'BACHELORS', bachelor: { year: 2021, gpa: null, scale: null }, programme_field: 'Computer Science' }, absent: ['programme_level'] },
  { id: 17, text: 'I graduated in 2022 with BBA', expect: { last_education: 'BACHELORS', bachelor: { year: 2022, gpa: null, scale: null }, programme_field: 'Business Administration' }, absent: ['programme_level'] },
  { id: 18, text: 'completed my bachelor in 2023, CGPA 3.62/4', expect: { last_education: 'BACHELORS', bachelor: { year: 2023, gpa: 3.62, scale: 4 } }, absent: ['programme_level'] },
  { id: 19, text: 'I completed HSC in 2022 with GPA 4.50/5', expect: { last_education: 'HSC', hsc: { year: 2022, gpa: 4.5, scale: 5 } }, absent: ['programme_level'] },
  { id: 20, text: 'I graduated in 2021 with BSc in CSE and want Masters in AI', expect: { last_education: 'BACHELORS', bachelor: { year: 2021, gpa: null, scale: null }, programme_level: 'MASTERS' } },
  { id: 21, text: "I want to do a bachelor's in computer science", expect: { programme_level: 'BACHELORS', programme_field: 'Computer Science' }, absent: ['last_education'] },
  { id: 22, text: 'ami masters korte chai', expect: { programme_level: 'MASTERS' }, absent: ['last_education'] },
  { id: 23, text: 'হ্যালো, আমি কোরিয়ায় ব্যাচেলর করতে চাই', expect: { programme_level: 'BACHELORS' }, absent: ['last_education'] },
  { id: 24, text: 'I want to learn Korean first, KLP', expect: { programme_level: 'KLP' }, absent: ['last_education'] },
  { id: 25, text: 'looking for EAP programme in Korea', expect: { programme_level: 'EAP' }, absent: ['last_education'] },
  { id: 26, text: 'I want to apply for a PhD in biotechnology', expect: { programme_level: 'PHD', programme_field: 'Biotechnology' }, absent: ['last_education'] },
  { id: 27, text: "Master's 2022 CGPA 3.8/4", expect: { masters: { year: 2022, gpa: 3.8, scale: 4 }, last_education: 'MASTERS' }, absent: ['programme_level'] },
  { id: 28, text: 'diploma in civil engineering 2021 3.55/4', expect: { diploma: { year: 2021, gpa: 3.55, scale: 4 }, last_education: 'DIPLOMA', programme_field: 'Civil Engineering' }, absent: ['programme_level'] },

  // --- 29..45: Lowercase, capitalized, Bengali, and bare names + negative guards ---
  { id: 29, text: 'my name is rakib hasan', expect: { name: 'rakib hasan' } },
  { id: 30, text: 'My name is Rafiul Islam', expect: { name: 'Rafiul Islam' } },
  { id: 31, text: 'name is anisur ahmed', expect: { name: 'anisur ahmed' } },
  { id: 32, text: 'full name: md. karim uddin', expect: { name: 'md. karim uddin' } },
  { id: 33, text: 'i am rakib hasan', expect: { name: 'rakib hasan' } },
  { id: 34, text: "I'm Nusrat Jahan", expect: { name: 'Nusrat Jahan' } },
  { id: 35, text: 'amar nam Fahim Rahman', expect: { name: 'Fahim Rahman' } },
  { id: 36, text: 'আমার নাম রাকিব হাসান', expect: { name: 'রাকিব হাসান' } },
  { id: 37, text: 'rakib hasan', expect: { name: 'rakib hasan' } },
  { id: 38, text: 'Shoaib Ahmed', expect: { name: 'Shoaib Ahmed' } },
  { id: 39, text: 'Md. Rahim Ahmed', expect: { name: 'Md. Rahim Ahmed' } },
  { id: 40, text: 'রাকিব হাসান', expect: { name: 'রাকিব হাসান' } },
  { id: 41, text: 'Bangladesh', expect: { country: 'Bangladesh' }, absent: ['name'] },
  { id: 42, text: "I'm Bangladeshi", expect: { country: 'Bangladesh' }, absent: ['name'] },
  { id: 43, text: 'Computer Science', expect: { programme_field: 'Computer Science' }, absent: ['name'] },
  { id: 44, text: 'I am looking for masters', expect: { programme_level: 'MASTERS' }, absent: ['name'] },
  { id: 45, text: 'hello again', expect: {}, absent: ['name'] },

  // --- 46..60: Dates of birth (ordinals, ISO, DMY, Bengali digits) ---
  { id: 46, text: '12th July 2005', expect: { dob: '2005-07-12' }, absent: ['intake'] },
  { id: 47, text: 'dob 1st January 2003', expect: { dob: '2003-01-01' } },
  { id: 48, text: 'born on 2nd Feb 2004', expect: { dob: '2004-02-02' } },
  { id: 49, text: 'date of birth: 3rd March 2001', expect: { dob: '2001-03-03' } },
  { id: 50, text: 'DOB 12 May 2004', expect: { dob: '2004-05-12' } },
  { id: 51, text: '2003-12-01', expect: { dob: '2003-12-01' } },
  { id: 52, text: '12/05/2000', expect: { dob: '2000-05-12' } },
  { id: 53, text: '২০০৩-০৫-০৫', expect: { dob: '2003-05-05' } },
  { id: 54, text: 'born 15 August 2003', expect: { dob: '2003-08-15' } },
  { id: 55, text: 'May 12, 2004', expect: { dob: '2004-05-12' } },
  { id: 56, text: '21st November 2002', expect: { dob: '2002-11-21' } },
  { id: 57, text: '22nd Dec 2001', expect: { dob: '2001-12-22' } },
  { id: 58, text: '23rd Sep 2003', expect: { dob: '2003-09-23' } },
  { id: 59, text: '31st Oct 2004', expect: { dob: '2004-10-31' } },
  { id: 60, text: 'dob 09.09.2004', expect: { dob: '2004-09-09' } },

  // --- 61..75: English proficiency (tests, scores, CEFR, MOI, negations) ---
  { id: 61, text: 'IELTS 6.5', expect: { language: { test: 'IELTS', score: 6.5, cefr: '' } } },
  { id: 62, text: 'I have IELTS 7', expect: { language: { test: 'IELTS', score: 7, cefr: '' } } },
  { id: 63, text: 'TOEFL 95', expect: { language: { test: 'TOEFL', score: 95, cefr: '' } } },
  { id: 64, text: 'PTE 62', expect: { language: { test: 'PTE', score: 62, cefr: '' } } },
  { id: 65, text: 'Duolingo 115', expect: { language: { test: 'Duolingo', score: 115, cefr: '' } } },
  { id: 66, text: 'my English is CEFR B2', expect: { language: { test: 'CEFR', score: null, cefr: 'B2' } } },
  { id: 67, text: 'my medium of instruction was English (MOI)', expect: { language: { test: 'MOI', score: null, cefr: '' } } },
  { id: 68, text: 'no IELTS', expect: { language: { test: 'none', score: null, cefr: '' } }, absent: ['name'] },
  { id: 69, text: 'IELTS নেই', expect: { language: { test: 'none', score: null, cefr: '' } } },
  { id: 70, text: 'ielts nai re vai', expect: { language: { test: 'none', score: null, cefr: '' } } },
  { id: 71, text: 'ইংরেজি টেস্ট দিইনি', expect: { language: { test: 'none', score: null, cefr: '' } } },
  { id: 72, text: 'will take IELTS later', expect: { language: { test: 'plan', score: null, cefr: '' } } },
  { id: 73, text: 'ielts dibo next month', expect: { language: { test: 'plan', score: null, cefr: '' } } },
  { id: 74, text: "I haven't taken IELTS and I'm not planning to yet", expect: { language: { test: 'none', score: null, cefr: '' } } },
  { id: 75, text: 'ielts 6.0, no problem', expect: { language: { test: 'IELTS', score: 6, cefr: '' } } },

  // --- 76..88: Countries, cities, phones, intakes, subjects ---
  { id: 76, text: 'বাংলাদেশ থেকে', expect: { country: 'Bangladesh' } },
  { id: 77, text: 'dhaka theke', expect: { country: 'Bangladesh' } },
  { id: 78, text: 'from Sri Lanka', expect: { country: 'Sri Lanka' } },
  { id: 79, text: 'from Nepal', expect: { country: 'Nepal' } },
  { id: 80, text: 'my phone is 01712345678', expect: { phone: '+8801712345678' } },
  { id: 81, text: 'contact +880 1712-345678', expect: { phone: '+8801712345678' } },
  { id: 82, text: 'Korea number +82 10 1234 5678', expect: { phone: '+821012345678' } },
  { id: 83, text: 'March 2027 intake', expect: { intake: '2027-03' } },
  { id: 84, text: 'মার্চ ২০২৭', expect: { intake: '2027-03' } },
  { id: 85, text: 'Fall 2027', expect: { intake: '2027-09' } },
  { id: 86, text: '2027-06', expect: { intake: '2027-06' } },
  { id: 87, text: 'কম্পিউটার সায়েন্স', expect: { programme_field: 'Computer Science' } },
  { id: 88, text: 'CSE te', expect: { programme_field: 'Computer Science' } },

  // --- 89..100: Multi-fact dense messages & control/question messages ---
  {
    id: 89,
    text: "Hi, I'm Nusrat Jahan. I want to do a bachelor's in business administration in Korea. I'm from Bangladesh. HSC 2021 GPA 4.83/5, SSC 2019 4.72/5. I have IELTS 6.5. March 2027 intake. DOB 12 May 2004.",
    expect: { name: 'Nusrat Jahan', programme_level: 'BACHELORS', programme_field: 'Business Administration', country: 'Bangladesh', hsc: { year: 2021, gpa: 4.83, scale: 5 }, ssc: { year: 2019, gpa: 4.72, scale: 5 }, language: { test: 'IELTS', score: 6.5, cefr: '' }, intake: '2027-03', dob: '2004-05-12', last_education: 'HSC' }
  },
  {
    id: 90,
    text: 'amar nam Rafi, hsc 2022 4.5/5, march 2027 intake',
    expect: { name: 'Rafi', hsc: { year: 2022, gpa: 4.5, scale: 5 }, intake: '2027-03', last_education: 'HSC' }
  },
  {
    id: 91,
    text: 'I finished my bachelor in 2023 with CGPA 3.62/4, IELTS 6.5, DOB 12th July 2001, my name is mahmudul hasan',
    expect: { last_education: 'BACHELORS', bachelor: { year: 2023, gpa: 3.62, scale: 4 }, language: { test: 'IELTS', score: 6.5, cefr: '' }, dob: '2001-07-12', name: 'mahmudul hasan' }
  },
  {
    id: 92,
    text: 'Hi, I am Shoaib Ahmed. HSC 2021 GPA 4.83/5, SSC 2019 4.72/5, IELTS 6.5, DOB 12th July 2005, March 2027 intake',
    expect: { name: 'Shoaib Ahmed', hsc: { year: 2021, gpa: 4.83, scale: 5 }, ssc: { year: 2019, gpa: 4.72, scale: 5 }, language: { test: 'IELTS', score: 6.5, cefr: '' }, dob: '2005-07-12', intake: '2027-03', last_education: 'HSC' }
  },
  {
    id: 93,
    text: 'masters in business, march 2027 intake, born 2 Jan 2001',
    expect: { programme_level: 'MASTERS', programme_field: 'Business', intake: '2027-03', dob: '2001-01-02' },
    absent: ['masters']
  },
  {
    id: 94,
    text: 'HSC 22 GPA 4.75, SSC 20 GPA 4.90, 01812345678, dob 5th Aug 2004',
    expect: { hsc: { year: 2022, gpa: 4.75, scale: 5 }, ssc: { year: 2020, gpa: 4.9, scale: 5 }, phone: '+8801812345678', dob: '2004-08-05', last_education: 'HSC' }
  },
  {
    id: 95,
    text: 'এইচএসসি ২০২১ জিপিএ ৪.৯, এসএসসি ২০১৯ জিপিএ ৪.৮, আইইএলটিএস ৬.৫',
    expect: { hsc: { year: 2021, gpa: 4.9, scale: 5 }, ssc: { year: 2019, gpa: 4.8, scale: 5 }, language: { test: 'IELTS', score: 6.5, cefr: '' }, last_education: 'HSC' }
  },
  { id: 96, text: 'how much are the fees?', expect: {}, absent: ['name', 'hsc', 'dob'], flags: { question: true, topic: 'fees' } },
  { id: 97, text: 'টিউশন ফি কত?', expect: {}, absent: ['name', 'hsc', 'dob'], flags: { topic: 'fees' } },
  { id: 98, text: 'can you guarantee me a visa?', expect: {}, absent: ['name'], flags: { question: true, topic: 'visa' } },
  { id: 99, text: 'stop asking me to confirm', expect: {}, absent: ['name'], flags: { stop_confirm: true } },
  { id: 100, text: 'I want to talk to a human counselor', expect: {}, absent: ['name'], flags: { asks_human: true } }
];

test('regression corpus: 100 anonymised lead messages parse field-by-field', () => {
  assert.equal(CORPUS.length, 100);
  for (const item of CORPUS) {
    const res = L.parseText(item.text);
    const got = byField(res.candidates);
    for (const [field, expected] of Object.entries(item.expect)) {
      assert.ok(got[field], `#${item.id} ("${item.text}") missing ${field}; got=${JSON.stringify(Object.keys(got))}`);
      assert.deepEqual(got[field].value, expected, `#${item.id} ("${item.text}") field ${field}`);
    }
    for (const field of item.absent || []) {
      assert.equal(got[field], undefined, `#${item.id} ("${item.text}") unexpectedly produced ${field}=${JSON.stringify(got[field])}`);
    }
    for (const [fk, fv] of Object.entries(item.flags || {})) {
      assert.equal(res.flags[fk], fv, `#${item.id} ("${item.text}") flag ${fk}`);
    }
  }
});

test('pending-field bare answers accept lowercase, Bengali, and 2-digit years', () => {
  const s = L.empty(1700000000000);
  assert.equal(L.parsePending('rakib hasan', s, { field: 'name' })[0].value, 'rakib hasan');
  assert.equal(L.parsePending('রাকিব হাসান', s, { field: 'name' })[0].value, 'রাকিব হাসান');
  assert.equal(L.parsePending('Bangladesh', s, { field: 'name' }).length, 0);
  assert.equal(L.parsePending('HSC 22', s, { field: 'hsc' })[0].value.year, 2022);
  assert.equal(L.parsePending('২০২২, ৪.৮৩', s, { field: 'hsc' })[0].value.year, 2022);
  assert.equal(L.parsePending('২০২২, ৪.৮৩', s, { field: 'hsc' })[0].value.gpa, 4.83);
  assert.equal(L.parsePending('12th July 2005', s, { field: 'dob' })[0].value, '2005-07-12');
});

test('engine: repeated asks reach EG_ASK_SAME_FIELD_MAX and hand off cleanly', () => {
  let state = L.empty(1700000000000);
  state.warmup_sent = true;
  state.turns = 1;
  let last = null;
  for (let i = 0; i < L.EG_ASK_SAME_FIELD_MAX + 1; i++) {
    last = E.runTurn({
      state,
      text: 'ok',
      isFirst: false,
      chatId: '8801000000000@c.us',
      now: 1700000000000 + (i + 1) * 60000
    });
    state = last.state;
  }
  assert.equal(last.action, 'human');
  assert.ok(last.ask_count >= L.EG_ASK_SAME_FIELD_MAX);
});

test('engine: repeated asks do not hand off prematurely while user gives valid facts', () => {
  let state = L.empty(1700000000000);
  state.warmup_sent = true;
  state.turns = 1;
  const msgs = ['my name is Rahim Uddin', 'HSC 2023 GPA 4.5', 'bachelor in computer science', 'I am from Bangladesh', 'my dob is 2005-03-12'];
  let last = null;
  for (let i = 0; i < msgs.length; i++) {
    last = E.runTurn({
      state,
      text: msgs[i],
      isFirst: false,
      packedQuestions: true,
      chatId: '8801000000001@c.us',
      now: 1700000000000 + (i + 1) * 60000
    });
    state = last.state;
    assert.equal(last.action, 'ask', 'turn ' + i + ' should ask, not prematurely hand off');
  }
  const fin = E.runTurn({
    state,
    text: 'IELTS 6.5',
    isFirst: false,
    packedQuestions: true,
    chatId: '8801000000001@c.us',
    now: 1700000600000
  });
  assert.equal(fin.action, 'final');
});

test('engine: observability records ai_mode, candidate_sources, applied, rejected, conflicts, ask_count', () => {
  let state = L.empty(1700000000000);
  state.warmup_sent = true;
  state.turns = 1;
  state = L.apply(state, [{ field: 'last_education', value: 'HSC', source: 'user_typed', confidence: 1 }], {}).state;
  const out = E.runTurn({
    state,
    text: 'IELTS 6.5, March 2020 intake, completed Diploma',
    isFirst: false,
    extraction: {
      ai_mode: 'hybrid',
      field_sources: { full_name: 'model' },
      fields: { full_name: { value: 'Rakib Hasan', confidence: 0.9 } }
    },
    chatId: '8801000000000@c.us',
    now: 1700000060000
  });
  const obs = out.observability;
  assert.equal(obs.ai_mode, 'hybrid');
  assert.ok(obs.candidate_sources.some((c) => c.field === 'language' && c.origin === 'parseText'));
  assert.ok(obs.candidate_sources.some((c) => c.field === 'name' && c.origin === 'model'));
  assert.ok(obs.applied.some((a) => a.field === 'language'));
  assert.ok(obs.applied.some((a) => a.field === 'name'));
  assert.ok(obs.rejected.some((r) => r.field === 'intake' && r.reason === 'past_intake'));
  assert.ok(obs.conflicts.some((c) => c.field === 'last_education'));
  assert.equal(typeof obs.ask_count, 'number');
  assert.ok(obs.ask_count >= 1);
});

test('EG · 03 wiring: Union Parse+Deterministic node and single-escaped regexes', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'eg-03-extract.json'), 'utf8'));
  assert.equal(wf.nodes.length, 14);
  const union = wf.nodes.find((n) => n.name === 'Union Parse+Deterministic');
  assert.ok(union, 'missing Union Parse+Deterministic');
  const js = union.parameters.jsCode;
  const nodeBody = js.slice(js.indexOf('// Always-run deterministic union'));
  assert.ok(nodeBody.includes('EG.leadstate.parseText(text)'));
  assert.ok(!nodeBody.includes('\\\\d'), 'regex backslash double-escaped in generated JSON');
  assert.ok(nodeBody.includes('/[\\d০-৯]/'));
  assert.equal(wf.connections['Parse'].main[0][0].node, 'Union Parse+Deterministic');
  assert.equal(wf.connections['Union Parse+Deterministic'].main[0][0].node, 'IF Retry');
  const fin = wf.nodes.find((n) => n.name === 'Finalize').parameters.jsCode;
  assert.ok(fin.includes("nodeJson('Union Parse+Deterministic')"));
  assert.ok(fin.includes("nodeJson('Parse Retry')"));
});

test('EG · 02 wiring: eg_turns Save Turn logs observability columns matching tables.json', () => {
  const tables = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'tables.json'), 'utf8'));
  const cols = new Set(tables.eg_turns.map((c) => c.name));
  for (const name of ['ai_mode', 'candidate_sources', 'applied', 'rejected', 'conflicts', 'ask_count']) {
    assert.ok(cols.has(name), 'tables.json eg_turns missing ' + name);
  }
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'eg-02-orchestrator.json'), 'utf8'));
  const saveTurn = wf.nodes.find((n) => n.name === 'Save Turn');
  assert.ok(saveTurn, 'missing Save Turn');
  for (const name of ['ai_mode', 'candidate_sources', 'applied', 'rejected', 'conflicts', 'ask_count']) {
    assert.ok(Object.prototype.hasOwnProperty.call(saveTurn.parameters.columns.value, name), 'Save Turn missing ' + name);
  }
});

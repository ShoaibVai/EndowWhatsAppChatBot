// ---------------------------------------------------------------------------
//  KB topics derived from real lead/student chats (2026-12-21).
//  Locks in the new answers and the widened detection patterns.
// ---------------------------------------------------------------------------
const test = require('node:test');
const assert = require('node:assert/strict');

require('../lib/util.cjs');
require('../lib/outbound.cjs');
const KB = require('../lib/kb.cjs');

const topicsOf = (q) => KB.detectTopics(q, 2);

test('training topics: new answers are detected for the real phrasings', () => {
  const cases = [
    ['Pte accept kre South korea te?', 'english_test_requirement', /IELTS/i],
    ['Interview hobe?', 'interview_info', /interview/i],
    ['Apni office a achen ajke?', 'office_hours', /Saturday/i],
    ['Apnader weekend kobe kobe thake r kokhon gele free pabo ektu janaben', 'office_hours', /Saturday/i],
    ['Can i call you later?', 'contact_counselor', /WhatsApp/i],
    ['Amar paper paisen?', 'application_status', /counselor/i],
    ['Apply korte chai', 'application_process', /counselor/i],
    ['South korea bachelor possible?', 'eligibility_check', /education/i],
    ['ami ki apply korte parbo', 'eligibility_check', /education/i],
  ];
  for (const [q, id, re] of cases) {
    const t = topicsOf(q);
    assert.ok(t.includes(id), `${q} -> expected ${id}, got ${t.join('+')}`);
    assert.match(KB.answerFor(id, 'en', { compact: true }), re, `${id} en answer`);
    assert.match(KB.answerFor(id, 'bn', { compact: true }), /[\u0980-\u09FF]/, `${id} bn script`);
    assert.doesNotMatch(KB.answerFor(id, 'banglish', { compact: true }), /[\u0980-\u09FF]/, `${id} banglish script`);
  }
});

test('training topics: transfer/change and the widened existing topics match real phrasings', () => {
  assert.ok(topicsOf('EAP sesh korar por onno te transfer newa jabe..?').includes('transfer_change'));
  assert.ok(topicsOf('Ami university change krte chai').includes('transfer_change'));
  assert.ok(topicsOf('credit transfer nye kaj kora hoy?').includes('transfer_change'));

  assert.ok(topicsOf('EAP programme available hanseo University te?').includes('eap_info'));
  assert.ok(topicsOf('Klp programme e jawa jbe?').includes('klp_info'));
  assert.ok(topicsOf('Kon kon University apply kora jabe').includes('university'));
  assert.ok(topicsOf('ki ki document lagbe').includes('required_documents'));
  assert.ok(topicsOf('Slovency?').includes('bank_statement'));
  assert.ok(topicsOf('March intake e apply kora jabe?').includes('intake'));
});

test('training topics: widened patterns stay out of the way of more specific answers', () => {
  // without IELTS still uses the dedicated no_ielts answer only
  const without = topicsOf('without ielts apply korte parbo?');
  assert.ok(without.includes('no_ielts'));
  assert.ok(!without.includes('english_test_requirement'));
  assert.ok(!without.includes('eligibility_check'));

  // known specific topics still win
  assert.equal(KB.detectTopic('Apnader office kothay?'), 'office_location');
  assert.equal(KB.detectTopic('amar ki visa hobe?'), 'will_i_get_visa');
  assert.ok(!topicsOf('Ami apply korte chai').includes('eligibility_check'));
});

test('training topics: every new entry answers safely in all three languages', () => {
  const NEW_IDS = [
    'english_test_requirement', 'interview_info', 'transfer_change', 'office_hours',
    'contact_counselor', 'application_status', 'application_process', 'eligibility_check',
  ];
  for (const id of NEW_IDS) {
    const e = KB.entryOf(id);
    assert.ok(e, `missing KB entry ${id}`);
    for (const lang of ['bn', 'banglish', 'en']) {
      const full = KB.answerFor(id, lang, { compact: false });
      const short = KB.answerFor(id, lang, { compact: true });
      assert.ok(full.length > 20 && short.length > 10, `${id}/${lang} too short`);
      assert.doesNotMatch(full, /100\s*%|guarantee/i, `${id}/${lang} promise wording`);
    }
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
require('../lib/notify.cjs');

const EG = globalThis.EG;
const N = EG.notify;

test('counselor chat ids normalise Bangladeshi local and international forms', () => {
  assert.equal(N.chatIdFor({ wa_number: '01712345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ wa_number: '+8801712345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ wa_number: '008801712345678' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ wa_number: '8801712345678@c.us' }), '8801712345678@c.us');
  assert.equal(N.chatIdFor({ wa_number: '' }), '');
  assert.equal(N.chatIdFor({ wa_number: '123' }), '');
});

test('a hidden @lid id is never presented as a phone number', () => {
  assert.equal(N.cleanPhone('123456789012345@lid'), '');
  assert.equal(N.cleanPhone('8801712345678@c.us'), '8801712345678');
  assert.equal(N.cleanPhone('+880 1712-345678'), '+880 1712-345678');
});

test('paused-update message ids are deterministic per conversation and time', () => {
  const a = N.updateMessageId({ conversation_id: 'c1', now: 1000 });
  const b = N.updateMessageId({ conversation_id: 'c1', now: 1000 });
  const c = N.updateMessageId({ conversation_id: 'c2', now: 2000 });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(a.indexOf('counselor-update-c1-') === 0);
});

test('a paused-update brief carries the name, phone, language and changes', () => {
  const text = N.updateBrief({
    student: { full_name: 'Old Name', wa_chat_id: '8801@c.us' },
    counselor: { name: 'Rina Akter' },
    conversation: { conversation_id: '8801@c.us' },
    update: { full_name: 'Nusrat Jahan', phone: '01712345678', language: 'bn', city: 'Dhaka' }
  });
  assert.ok(/Student update \(AI paused\)/i.test(text));
  assert.ok(/Nusrat Jahan/.test(text));
  assert.ok(/01712345678/.test(text));
  assert.ok(/Language: bn/.test(text));
  assert.ok(/Update city: Dhaka/.test(text));
  assert.ok(/Rina Akter/.test(text));
});

test('update delivery is refused when disabled or the counselor has no number', () => {
  assert.equal(N.shouldSendUpdate({ enabled: false, counselor: { wa_number: '01712345678' } }).reason, 'disabled');
  assert.equal(N.shouldSendUpdate({ enabled: true, counselor: { wa_number: '' } }).reason, 'no_counselor_number');
  assert.equal(N.shouldSendUpdate({ enabled: true, counselor: { wa_number: '01712345678' } }).ok, true);
});

test('the complex and wrong-channel briefs handle a missing phone safely', () => {
  const complex = N.complexBrief({
    student: { full_name: 'Nusrat Jahan' },
    assignment: { assignment_id: 'asg_1' },
    counselor: { name: 'Nusrat Jahan' },
    question: 'A question',
    phone: '123456789012345@lid'
  });
  assert.ok(/Phone: not provided/.test(complex));
  const wrong = N.wrongChannelBrief({
    student: { full_name: 'Nusrat Jahan' },
    counselor: { name: 'Sabbir Hossain' },
    question: 'A question',
    phone: ''
  });
  assert.ok(/Phone: not provided/.test(wrong));
});

const test = require('node:test');
const assert = require('node:assert/strict');
require('../lib/util.cjs');
const S = require('../lib/spam.cjs');

const NOW = 1_800_000_000_000;

function msg(minutesAgo, body, direction) {
  return { direction: direction || 'in', created_ms: NOW - minutesAgo * 60 * 1000, body: body || 'hello', body_hash: require('../lib/util.cjs').hash(body || 'hello') };
}

test('a normal message is allowed', () => {
  const out = S.rateDecision({ text: 'I want to study bachelor in Korea', messages: [msg(2, 'hi')], nowMs: NOW });
  assert.equal(out.action, 'allow');
});

test('per-chat rate limit results in a temporary mute', () => {
  const messages = Array.from({ length: 6 }, (_, i) => msg(0.1 + i * 0.1, 'message ' + i));
  const out = S.rateDecision({ text: 'one more', messages, nowMs: NOW, config: { chatPerMin: 6 } });
  assert.equal(out.action, 'mute');
  assert.ok(out.reasons.includes('chat_rate_minute'));
});

test('global rate limit throttles rather than muting', () => {
  const out = S.rateDecision({ text: 'hello', messages: [], nowMs: NOW, globalCount: 100, config: { globalPerMin: 60 } });
  assert.equal(out.action, 'throttle');
  assert.equal(out.wait_ms, 20000);
});

test('repeated identical messages escalate', () => {
  const messages = [msg(1, 'I said hello'), msg(2, 'I said hello'), msg(3, 'I said hello')];
  const out = S.rateDecision({ text: 'I said hello', messages, nowMs: NOW, config: { duplicateWindow: 5 } });
  assert.equal(out.action, 'mute');
  assert.ok(out.reasons.includes('repetition_mute'));
});

test('spam links and scam terms are blocked', () => {
  const out = S.rateDecision({ text: 'Earn money fast with crypto, click here https://scam.example', messages: [], nowMs: NOW });
  assert.equal(out.action, 'block');
  assert.ok(out.score >= 60);
});

test('warning cooldown is respected', () => {
  assert.equal(S.shouldWarn(0, NOW, 30), true);
  assert.equal(S.shouldWarn(NOW - 10 * 60 * 1000, NOW, 30), false);
  assert.equal(S.shouldWarn(NOW - 31 * 60 * 1000, NOW, 30), true);
});

test('outbound guard detects a repeated reply and stores a bounded history', () => {
  const first = S.outboundGuard('Hello there', []);
  assert.equal(first.ok, true);
  const history = S.noteOutbound([], first.hash, 6);
  const second = S.outboundGuard('Hello there', history);
  assert.equal(second.ok, false);
  assert.equal(second.repeated, true);
});

test('isSpamText is conservative for ordinary study messages', () => {
  assert.equal(S.isSpamText('I want to study masters in Korea'), false);
  assert.equal(S.isSpamText('Buy crypto now, guaranteed returns'), true);
});

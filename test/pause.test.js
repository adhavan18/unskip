import test from 'node:test';
import assert from 'node:assert/strict';
import { limitFrom, withPauses } from '../src/pause.js';

test('limitFrom checks only incomplete process tails for explicit limit phrases', () => {
  assert.equal(limitFrom({ finalText: 'rate limit' }), null);
  assert.equal(limitFrom({ tail: 'Test 429 failed' }), null);
  assert.equal(limitFrom({ status: 'completed', tail: 'HTTP 429 rate limit' }), null);
  assert.match(limitFrom({ status: 'no-result', tail: 'HTTP 429 usage limit' }).reason, /429/);
});

test('limitFrom looks again after fifteen minutes when the reset is far away', () => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  const limit = limitFrom({ status: 'error', tail: 'rate limit; try again at 2031-01-01T00:00:00Z' }, () => now);
  assert.equal(limit.until, now + 15 * 60 * 1000);
});

test('withPauses writes pause and continued events without counting a limited call as failure', async () => {
  const events = [];
  const sleeps = [];
  let calls = 0;
  let clock = Date.parse('2030-01-01T00:00:00Z');
  const value = await withPauses(async () => ++calls === 1
    ? { status: 'error', tail: 'rate limit; try again at 2030-01-01T00:00:05Z' }
    : { status: 'completed', finalText: 'answer' }, {
    log: (event) => events.push(event),
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    now: () => clock,
  });
  assert.equal(value.finalText, 'answer');
  assert.deepEqual(sleeps, [5000]);
  assert.deepEqual(events.map((event) => event.type), ['paused', 'continued']);
});

 test('an expired usage notice waits fifteen minutes before retrying', async () => {
  const sleeps = [];
  const events = [];
  let calls = 0;
  let clock = Date.now();
  await withPauses(async () => ++calls === 1 ? { status: 'error', tail: 'usage limit' } : { status: 'completed', finalText: 'ok' }, {
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    log: (event) => events.push(event),
  });
  assert.equal(sleeps[0], 15 * 60 * 1000);
  assert.equal(events[0].type, 'paused');
});

test('knows the words tirion uses when an allowance is used up', () => {
  const now = () => 1000;
  const used = (time) => ({ status: 'failed', tail: `t: your allowance with the provider is used up until it resets in ${time}: continue it once it does` });
  assert.equal(limitFrom(used('29d 19h'), now).until, 1000 + 15 * 60 * 1000);
  assert.equal(limitFrom(used('4m 10s'), now).until, 1000 + 250 * 1000);
  assert.ok(limitFrom({ status: 'failed', tail: 'claude-plan is out of quota' }, now));
});

test('waits for every way tirion says that the claude plan cannot answer now', () => {
  for (const tail of [
    "Your Claude plan's limit is reached · try again once it resets", 'Your Claude plan\u2019s limit is reached',
    'quota exhausted; resets in 3h 10m (18:00)', "Fable's weekly limit reached", '5-hour limit reached',
    'claude-plan is at capacity · try again in a moment', "Claude Code isn't signed in",
    "Claude Code's sign-in has expired", 'Claude Code is being updated · waiting for it.',
  ]) assert.ok(limitFrom({ status: 'failed', tail }), tail);
  assert.equal(limitFrom({ status: 'failed', tail: 'the limit of 12 model requests was reached' }), null);
});

test('three failed calls in a row make the crew wait, whatever the words are', async () => {
  const streak = { count: 0 };
  const events = [];
  let clock = 0;
  const options = { streak, log: (event) => events.push(event.type), now: () => clock, sleep: async (ms) => { clock += ms; } };
  const broken = async () => ({ status: 'failed', tail: 'words nobody has seen' });
  await withPauses(broken, options);
  await withPauses(broken, options);
  assert.deepEqual(events, []);
  let calls = 0;
  const answer = await withPauses(async () => (++calls === 1 ? broken() : { status: 'completed' }), options);
  assert.equal(answer.status, 'completed');
  assert.deepEqual(events, ['paused', 'continued']);
  assert.equal(streak.count, 0);
});

test('a call that never works is given up in the end', async () => {
  let clock = 0;
  const result = await withPauses(async () => ({ status: 'failed', tail: 'no' }), { streak: { count: 5 }, now: () => clock, sleep: async (ms) => { clock += ms; } });
  assert.equal(result.status, 'failed');
  assert.equal(clock, 8 * 15 * 60 * 1000);
});

test('a failed call with an answer in it does not count as silence', async () => {
  const streak = { count: 2 };
  const result = await withPauses(async () => ({ status: 'failed', finalText: 'The test still fails.', tail: '' }), { streak, sleep: async () => assert.fail('must not wait') });
  assert.equal(result.status, 'failed');
  assert.equal(streak.count, 0);
});

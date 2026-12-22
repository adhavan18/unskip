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

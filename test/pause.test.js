import test from 'node:test';
import assert from 'node:assert/strict';
import { limitFrom, withPauses } from '../src/pause.js';

test('limitFrom checks only incomplete process tails for explicit limit phrases', () => {
  assert.equal(limitFrom({ finalText: 'rate limit' }), null);
  assert.equal(limitFrom({ tail: { stderr: 'Test 429 failed' } }), null);
  assert.equal(limitFrom({ status: 'completed', tail: { stderr: 'HTTP 429 rate limit' } }), null);
  assert.match(limitFrom({ status: 'no-result', tail: { stderr: 'HTTP 429 usage limit' } }).reason, /429/);
});

test('limitFrom caps distant retry times at six hours using the injected clock', () => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  const limit = limitFrom({ status: 'error', tail: { stderr: 'rate limit; try again at 2031-01-01T00:00:00Z' } }, () => now);
  assert.equal(limit.until, now + 6 * 60 * 60 * 1000);
});

test('withPauses writes pause and continued events without counting a limited call as failure', async () => {
  const events = [];
  const sleeps = [];
  let calls = 0;
  let clock = Date.parse('2030-01-01T00:00:00Z');
  const value = await withPauses(async () => ++calls === 1
    ? { status: 'error', tail: { stderr: 'rate limit; try again at 2030-01-01T00:00:05Z' } }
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
  await withPauses(async () => ++calls === 1 ? { status: 'error', tail: { stderr: 'usage limit' } } : { status: 'completed', finalText: 'ok' }, {
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    log: (event) => events.push(event),
  });
  assert.equal(sleeps[0], 15 * 60 * 1000);
  assert.equal(events[0].type, 'paused');
});

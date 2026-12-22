import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { atMost, oneAtATime } from '../src/lock.js';

async function most(lock) {
  let now = 0;
  let peak = 0;
  const order = [];
  const results = await Promise.allSettled([0, 1, 2, 3, 4, 5].map((n) => lock(async () => {
    order.push(n);
    now += 1;
    peak = Math.max(peak, now);
    await delay(10);
    now -= 1;
    if (n === 1) throw new Error('one fails');
    return n;
  })));
  return { peak, order, failed: results.filter((item) => item.status === 'rejected').length };
}

test('no more than the given number run at once, in order, and a failure frees its place', async () => {
  assert.deepEqual(await most(atMost(2)), { peak: 2, order: [0, 1, 2, 3, 4, 5], failed: 1 });
  assert.deepEqual(await most(oneAtATime()), { peak: 1, order: [0, 1, 2, 3, 4, 5], failed: 1 });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { overNetwork } from '../src/network.js';

const base = { failed: (result) => !result.ok, text: (result) => result.text ?? '', sleep: async () => {} };

test('a step that fails while offline is done again when the network is back', async () => {
  const results = [{ ok: false }, { ok: true }];
  const net = [false, false, true];
  const lines = [];
  const result = await overNetwork(async () => results.shift(), { ...base, online: async () => net.shift(), log: (line) => lines.push(line.type) });
  assert.equal(result.ok, true);
  assert.deepEqual(lines, ['offline', 'online']);
});

test('a real failure is given back at once', async () => {
  let runs = 0;
  const result = await overNetwork(async () => { runs += 1; return { ok: false, text: 'stale info' }; }, { ...base, online: async () => true });
  assert.equal(result.ok, false);
  assert.equal(runs, 1);
});

test('a drop that is already over is tried again, but not forever', async () => {
  let runs = 0;
  await overNetwork(async () => { runs += 1; return { ok: false, text: 'Could not resolve host: github.com' }; }, { ...base, online: async () => true });
  assert.equal(runs, 3);
});

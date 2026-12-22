import test from 'node:test';
import assert from 'node:assert/strict';
import { gateAndMerge } from '../src/merger.js';
import { createSonar } from '../src/sonar.js';

function setup(results) {
  const calls = { pushes: 0, asked: [], merged: null };
  let twins = 0;
  const github = {
    findMerged: async () => null,
    push: async () => { calls.pushes += 1; },
    ensurePullRequest: async () => ({ number: 7, url: 'u', state: 'OPEN' }),
    mergeExact: async ({ sha }) => { calls.merged = sha; },
    comment: async () => {},
  };
  const sonar = {
    knows: async () => true,
    pullRequestResult: async ({ sha }) => { calls.asked.push([...sha]); return results.shift()(sha); },
  };
  const change = { sha: 's0', branch: 'b', dir: '.', repo: 'r', projectKey: 'p', twin: async () => `s${++twins}` };
  return { calls, github, sonar, change };
}

test('the scan of the commit before counts for its twin, and the newest one is merged', async () => {
  const { calls, ...parts } = setup([() => ({ gate: 'OK', issues: [], sha: 's0' })]);
  const lines = [];
  const result = await gateAndMerge({ ...parts, recheck: async () => true, log: (type, data) => lines.push({ type, ...data }) });
  assert.equal(result.merged, true);
  assert.equal(calls.merged, 's1');
  assert.equal(calls.pushes, 2);
  assert.equal(lines.find((line) => line.type === 'sonar').scanned, 's0');
});

test('no scan means another twin, and never a merge without one', async () => {
  const late = setup([() => ({ gate: 'TIMEOUT' }), () => ({ gate: 'OK', issues: [], sha: 's1' })]);
  assert.equal((await gateAndMerge({ ...late, recheck: async () => true })).merged, true);
  assert.deepEqual(late.calls.asked, [['s0', 's1'], ['s0', 's1', 's2']]);
  const never = setup(Array.from({ length: 6 }, () => () => ({ gate: 'TIMEOUT' })));
  assert.equal((await gateAndMerge({ ...never, recheck: async () => true })).merged, false);
  assert.equal(never.calls.merged, null);
});

test('after a repair the scan of the refused commit does not count', async () => {
  const { calls, ...parts } = setup([
    () => ({ gate: 'ERROR', issues: [{ rule: 'x' }], sha: 's0' }),
    () => ({ gate: 'OK', issues: [], sha: 'repaired' }),
  ]);
  await gateAndMerge({ ...parts, fixAgain: async () => 'repaired', recheck: async () => true });
  assert.deepEqual(calls.asked[1], ['repaired', 's2']);
  assert.equal(calls.merged, 's2');
});

test('a scan of any other commit is not accepted', async () => {
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ pullRequests: [{ key: '7', commit: { sha: 'other' } }] }) });
  const sonar = createSonar({ fetch, pollMs: 1, env: {} });
  assert.equal(await sonar.knows({ projectKey: 'p', pr: 7 }), true);
  assert.equal((await sonar.pullRequestResult({ projectKey: 'p', pr: 7, sha: ['s0', 's1'], timeoutMs: 40 })).gate, 'TIMEOUT');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { gateAndMerge } from '../src/merger.js';

function fixture(result) {
  const calls = [];
  let pushed = false;
  return {
    calls,
    change: { repo: 'o/r', branch: 'work', dir: '/work', projectKey: 'p', sha: 'a' },
    github: {
      findMerged: async () => { calls.push('find-merged'); return null; },
      push: async () => { pushed = true; calls.push('push'); },
      ensurePullRequest: async () => {
        if (!pushed) throw new Error('branch was not pushed');
        calls.push('ensure-pr');
        return { number: 4 };
      },
      mergeExact: async ({ sha }) => calls.push(`merge:${sha}`),
      comment: async ({ body }) => calls.push(`comment:${body}`),
    },
    sonar: { pullRequestResult: async ({ sha }) => { calls.push(`sonar:${sha}`); return typeof result === 'function' ? result(sha) : result; } },
  };
}

test('merges green exact commit after referee recheck', async () => {
  const f = fixture({ gate: 'OK', issues: [], conditions: [] });
  const result = await gateAndMerge({ ...f, recheck: async () => true, fixAgain: async () => null });
  assert.equal(result.merged, true);
  assert.ok(f.calls.includes('merge:a'));
  assert.deepEqual(f.calls.slice(0, 3), ['find-merged', 'push', 'ensure-pr']);
  assert.ok(f.calls.indexOf('ensure-pr') < f.calls.indexOf('sonar:a'));
});

test('issues on a green gate still go back to fixer', async () => {
  let fixed;
  const f = fixture((sha) => sha === 'a' ? { gate: 'OK', issues: [{ rule: 'x' }], conditions: ['c'] } : { gate: 'OK', issues: [], conditions: [] });
  const result = await gateAndMerge({ ...f, maxRounds: 1, fixAgain: async (input) => { fixed = input; return 'b'; }, recheck: async () => true });
  assert.equal(fixed.issues.length, 1);
  assert.equal(result.merged, true);
  assert.ok(f.calls.includes('merge:b'));
});

test('does not merge a moved head after checking exact sha', async () => {
  const f = fixture({ gate: 'OK', issues: [], conditions: [] });
  f.github.mergeExact = async ({ sha }) => { assert.equal(sha, 'a'); throw new Error('head changed'); };
  const result = await gateAndMerge({ ...f, recheck: async () => true, fixAgain: async () => null });
  assert.equal(result.merged, false);
  assert.match(result.reason, /Exact-commit/);
  assert.ok(f.calls.some((call) => String(call).startsWith('comment:')));
});

test('returns an already merged exact-commit PR without pushing or waiting for Sonar', async () => {
  const f = fixture({ gate: 'ERROR' });
  f.github.findMerged = async () => { f.calls.push('find-merged'); return { number: 4, state: 'MERGED', url: 'https://example/pr/4' }; };
  const events = [];
  const result = await gateAndMerge({ ...f, log: (type, fields) => events.push([type, fields]) });
  assert.equal(result.merged, true);
  assert.equal(result.url, 'https://example/pr/4');
  assert.deepEqual(f.calls, ['find-merged']);
  assert.equal(f.calls.includes('push'), false);
  assert.equal(f.calls.some((call) => String(call).startsWith('sonar:')), false);
  assert.deepEqual(events, [['merged', { number: 4, url: 'https://example/pr/4', sha: 'a' }]]);
});

test('logs pull request and every sonar round, and returns the URL', async () => {
  const f = fixture({ gate: 'OK', issues: [] });
  f.github.ensurePullRequest = async () => ({ number: 4, state: 'OPEN', url: 'u' });
  const events = [];
  const result = await gateAndMerge({ ...f, recheck: async () => true, fixAgain: async () => null, log: (...event) => events.push(event) });
  assert.equal(result.url, 'u');
  assert.deepEqual(events.map(([type]) => type), ['pull-request', 'sonar', 'merged']);
  assert.deepEqual(events[1][1], { number: 4, sha: 'a', gate: 'OK', issues: [] });
});

test('push, pull-request, and comment errors reject without reporting merged', async (t) => {
  for (const stage of ['push', 'ensurePullRequest', 'comment']) {
    await t.test(stage, async () => {
      const f = fixture({ gate: 'ERROR', issues: [] });
      const expected = new Error(`${stage} failed`);
      if (stage === 'push') f.github.push = async () => { throw expected; };
      if (stage === 'ensurePullRequest') f.github.ensurePullRequest = async () => { throw expected; };
      if (stage === 'comment') {
        f.github.comment = async () => { throw expected; };
      }
      await assert.rejects(gateAndMerge({ ...f, maxRounds: 0, fixAgain: async () => null, recheck: async () => true }), (error) => error === expected);
    });
  }
});

test('red gate fixes up to rounds and leaves pull request open', async () => {
  const f = fixture({ gate: 'ERROR', issues: [], conditions: ['failed'] });
  const result = await gateAndMerge({ ...f, maxRounds: 1, fixAgain: async () => 'b', recheck: async () => true });
  assert.equal(result.merged, false);
  assert.equal(result.rounds.length, 2);
  assert.ok(f.calls.some((call) => String(call).startsWith('comment:')));
});

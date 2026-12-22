import test from 'node:test';
import assert from 'node:assert/strict';
import { createGitHub } from '../src/github.js';

test('push uses force-with-lease and refuses protected branches', async () => {
  const calls = [];
  const github = createGitHub({ allowed: ['o/r'], run: async (argv) => { calls.push(argv); return { code: 0, stdout: '', stderr: '' }; } });
  await github.push({ dir: '/work', branch: 'work', remote: 'origin' });
  assert.deepEqual(calls.map((argv) => argv[1]), ['fetch', 'push']);
  assert.ok(calls[0].includes('--prune'));
  assert.ok(calls[1].includes('--force-with-lease'));
  await assert.rejects(github.push({ dir: '/work', branch: 'main' }), /protected/);
});

test('restart finds an existing open or merged pull request without creating another', async () => {
  const calls = [];
  const github = createGitHub({ allowed: ['o/r'], run: async (argv) => { calls.push(argv); return { code: 0, stdout: '[{"number":9,"state":"OPEN","url":"u"}]', stderr: '' }; } });
  assert.deepEqual(await github.ensurePullRequest({ repo: 'o/r', branch: 'work', base: 'main', title: 't', body: 'b' }), { number: 9, state: 'OPEN', url: 'u' });
  assert.equal(calls.filter((argv) => argv.includes('create')).length, 0);
  assert.ok(calls[0].includes('--repo') && calls[0].includes('o/r'));
});

test('refuses wrong repo and passes configured repo to create', async () => {
  let calls = [];
  const github = createGitHub({ allowed: ['o/r'], run: async (argv) => { calls.push(argv); return calls.length === 1 ? { code: 0, stdout: '[]', stderr: '' } : { code: 0, stdout: 'https://github.com/o/r/pull/10', stderr: '' }; } });
  await assert.rejects(github.ensurePullRequest({ repo: 'fork/x', branch: 'b' }), /not allowed/);
  assert.deepEqual(await github.ensurePullRequest({ repo: 'o/r', branch: 'b' }), { number: 10, state: 'OPEN', url: 'https://github.com/o/r/pull/10' });
  assert.ok(calls[1].includes('--repo') && calls[1].includes('o/r'));
});

test('merge is guarded by exact commit and recognizes an already merged PR', async () => {
  const calls = [];
  const github = createGitHub({ run: async (argv) => { calls.push(argv); return calls.length === 1 ? { code: 1, stdout: '', stderr: 'already merged' } : { code: 0, stdout: '{"number":3,"state":"MERGED","url":"u"}', stderr: '' }; } });
  const result = await github.mergeExact({ repo: 'o/r', number: 3, sha: 'abc' });
  assert.equal(result.state, 'MERGED');
  assert.ok(calls[0].includes('--match-head-commit') && calls[0].includes('abc'));
});

test('updates a marked comment using the numeric issue-comment id', async () => {
  const calls = [];
  const github = createGitHub({ run: async (argv) => { calls.push(argv); return calls.length === 1 ? { code: 0, stdout: '[{"id":12,"body":"<!-- marker --> old"}]', stderr: '' } : { code: 0, stdout: '', stderr: '' }; } });
  await github.comment({ repo: 'o/r', number: 3, marker: '<!-- marker -->', body: 'new' });
  assert.ok(calls[0].includes('repos/o/r/issues/3/comments') && calls[0].includes('--paginate'));
  assert.match(calls[1].join(' '), /issues\/comments\/12/);
  assert.ok(calls[1].includes('PATCH'));
});

test('finds a merged pull request only when its head matches the requested sha', async () => {
  const github = createGitHub({ allowed: ['o/r'], run: async () => ({ code: 0, stdout: '[{"number":9,"state":"MERGED","url":"u","headRefOid":"wanted"}]', stderr: '' }) });
  const pr = await github.findMerged({ repo: 'o/r', branch: 'work', sha: 'wanted' });
  assert.deepEqual(pr, { number: 9, state: 'MERGED', url: 'u' });
});

test('returns null for a merged pull request with a different head', async () => {
  const github = createGitHub({ allowed: ['o/r'], run: async () => ({ code: 0, stdout: '[{"number":9,"state":"MERGED","url":"u","headRefOid":"other"}]', stderr: '' }) });
  assert.equal(await github.findMerged({ repo: 'o/r', branch: 'work', sha: 'wanted' }), null);
});

test('ensure creates when there is no open pull request, regardless of merged history', async () => {
  let calls = 0;
  const github = createGitHub({ allowed: ['o/r'], run: async () => ({ code: 0, stdout: ++calls === 1 ? '[]' : 'https://github.com/o/r/pull/10', stderr: '' }) });
  const pr = await github.ensurePullRequest({ repo: 'o/r', branch: 'work', base: 'main', title: 't', body: 'b', sha: 'wanted' });
  assert.deepEqual(pr, { number: 10, state: 'OPEN', url: 'https://github.com/o/r/pull/10' });
});

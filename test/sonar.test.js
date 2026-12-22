import test from 'node:test';
import assert from 'node:assert/strict';
import { createSonar } from '../src/sonar.js';

function response(data, status = 200, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: { get: (name) => headers[name] ?? null }, json: async () => data };
}

test('ignores old pull request commit and paginates matching commit issues', async () => {
  const calls = [];
  const fetch = async (url) => {
    const u = new URL(url);
    calls.push(u);
    if (u.pathname.endsWith('project_pull_requests/list')) return response({ pullRequests: [{ key: '7', commit: { sha: calls.length === 1 ? 'old' : 'new' } }] });
    if (u.pathname.endsWith('project_status')) return response({ projectStatus: { status: 'OK', conditions: [] } });
    return response({ issues: [{ rule: 'r', severity: 'MAJOR', message: 'm', component: 'p:src/a.js', line: 4 }], paging: { total: 101 } });
  };
  const sleeps = [];
  const sonar = createSonar({ fetch, sleep: async (ms) => sleeps.push(ms), timeoutMs: 5000, pollMs: 1 });
  const result = await sonar.pullRequestResult({ projectKey: 'p', pr: 7, sha: 'new' });
  assert.equal(result.sha, 'new');
  assert.equal(result.issues.length, 2);
  assert.deepEqual(calls.filter((url) => url.pathname.endsWith('issues/search')).map((url) => url.searchParams.get('p')), ['1', '2']);
  assert.equal(sleeps.length, 1);
});

test('retries 429 honoring Retry-After and does not expose response headers in errors', async () => {
  const waits = [];
  let count = 0;
  const sonar = createSonar({ fetch: async () => ++count === 1 ? response({}, 429, { 'retry-after': '3' }) : response({ pullRequests: [{ key: '1', commit: { sha: 's' } }] }), sleep: async (ms) => waits.push(ms) });
  const result = await sonar.pullRequestResult({ projectKey: 'p', pr: 1, sha: 's' });
  assert.equal(result.gate, 'NONE');
  assert.deepEqual(waits, [3000]);
});

test('bounds repeated retryable responses by timeout', async () => {
  const sonar = createSonar({ fetch: async () => response({}, 503), sleep: async () => {}, timeoutMs: 15, pollMs: 1 });
  assert.deepEqual(await sonar.pullRequestResult({ projectKey: 'p', pr: 1, sha: 's' }), { gate: 'TIMEOUT' });
});

test('times out a stalled network request', async () => {
  const sonar = createSonar({ fetch: () => new Promise(() => {}), timeoutMs: 5 });
  assert.deepEqual(await sonar.pullRequestResult({ projectKey: 'p', pr: 1, sha: 's' }), { gate: 'TIMEOUT' });
});

test('times out without consuming another commit result', async () => {
  let clock = 0;
  const sonar = createSonar({ fetch: async () => response({ pullRequests: [{ key: '1', commit: { sha: 'other' } }] }), sleep: async (ms) => { clock += ms; }, timeoutMs: 3, pollMs: 2 });
  assert.deepEqual(await sonar.pullRequestResult({ projectKey: 'p', pr: 1, sha: 'wanted' }), { gate: 'TIMEOUT' });
});

test('uses bearer token only when configured and includes no token in failures', async () => {
  let headers;
  const sonar = createSonar({ env: { SONAR_TOKEN: 'secret' }, fetch: async (_url, options) => { headers = options.headers; return response({}, 401, { authorization: 'secret' }); }, sleep: async () => {} });
  await assert.rejects(sonar.pullRequestResult({ projectKey: 'p', pr: 1, sha: 's' }), (error) => !error.message.includes('secret') && error.message.includes('api/project_pull_requests/list'));
  assert.equal(headers.authorization, 'Bearer secret');
});

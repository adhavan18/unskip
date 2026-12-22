import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/report.js';

test('report covers recovery, decisions, merged tests and escapes event text', () => {
  const report = buildReport({ events: [
    { type: 'night-start', at: '2025-01-01T00:00:00Z', commit: 'abc', total: 1 },
    { type: 'ran', id: 'a', file: 'test.js', line: 9, title: '<script>alert(1)</script>', verdict: 'passes', assertions: 2, runs: 5 },
    { type: 'judged', id: 'b', verdict: 'wrong test', why: 'expected value?' },
    { type: 'pull-request', id: 'a', number: 7, url: 'https://example.test/7' },
    { type: 'bug-check', id: 'a', tried: 1, caught: true, onlyThisTest: true },
    { type: 'merged', id: 'a', number: 7, url: 'https://example.test/7', sha: 'def', mode: 'revive' },
    { type: 'finished', id: 'c', verdict: 'hollow' },
    { type: 'night-end', at: '2025-01-01T01:00:00Z' },
  ] });
  assert.match(report.markdown, /1 tests are on guard/);
  assert.equal(report.data.onlyRevivedTestsCatch, 1);
  assert.match(report.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(report.html, /<script>alert/);
  assert.match(report.html, /https:\/\/example\.test\/7/);
  assert.equal(report.data.counts.hollow, 1);
});

test('empty night reports missing facts and handles a stop followed by resume', () => {
  const empty = buildReport({ events: [] });
  assert.match(empty.markdown, /not recorded/);
  assert.match(empty.markdown, /Nothing recorded/);
  const resumed = buildReport({ events: [
    { type: 'night-start', at: '2025-01-01T00:00:00Z' },
    { type: 'ran', at: '2025-01-01T00:20:00Z', id: 'x', title: 'x' },
    { type: 'process-start', at: '2025-01-01T02:00:00Z', resumed: true },
  ] });
  assert.match(resumed.markdown, /Stopped 2025-01-01T00:20:00Z; restarted 2025-01-01T02:00:00Z/);
});

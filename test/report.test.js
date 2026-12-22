import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, facts } from '../src/report.js';

const base = '2025-01-01T';
const at = (clock) => `${base}${clock}:00Z`;

 test('facts classify merges and retain the last bug check and finish per id', () => {
  const result = facts({ events: [
    { type: 'bug-check', id: 'a', caught: 1, onlyThisTest: 1 },
    { type: 'bug-check', id: 'a', tried: 8, caught: 3, onlyThisTest: 1 },
    { type: 'finished', id: 'b', verdict: 'hollow' },
    { type: 'finished', id: 'b', verdict: 'flaky' },
    { type: 'merged', id: 'a', mode: 'fix' }, { type: 'merged', id: 'b', mode: 'setup' },
  ] });
  assert.equal(result.merged[0].check.caught, 3);
  assert.equal(result.fixes.length, 1);
  assert.equal(result.revived.length, 1);
  assert.equal(result.counts.flaky, 1);
  assert.equal(result.counts.hollow, 0);
  const unverified = facts({ events: [
    { type: 'merged', id: 'a', mode: 'revive', sha: 'merged-sha' },
    { type: 'sonar', id: 'a', gate: 'OK', sha: 'old-sha' },
  ] });
  assert.equal(unverified.allSonarPassed, false);
});

test('full report shows timing, stop, pause, refusal, sonar history, decisions and escaped text', () => {
  const report = buildReport({ target: { name: 'A project' }, timeZone: 'UTC', events: [
    { type: 'night-start', at: at('00:00'), commit: 'abc', total: 4 },
    { type: 'scouted', at: at('00:01'), total: 3324 },
    { type: 'ran', at: at('00:10'), id: 'a', file: 'test/a.js', line: 8, title: '<script>alert(1)</script>' },
    { type: 'judged', at: at('00:12'), id: 'a', verdict: 'fix', why: 'wrong branch', quote: 'expected < 2' },
    { type: 'paused', at: at('00:20'), reason: 'model budget', until: 'later' },
    { type: 'continued', at: at('01:20') },
    { type: 'process-start', at: at('02:00'), resumed: true, pid: 10 },
    { type: 'refused', at: at('02:10'), id: 'b', by: 'reviewer', reasons: ['unsafe change', 'scope'] },
    { type: 'judged', at: at('02:20'), id: 'b', verdict: 'wrong-test', why: 'bad expected value', quote: 'actual 4', question: 'Check the expected value.' },
    { type: 'ran', at: at('02:30'), id: 'a', file: 'test/a.js', line: 8, title: 'restored test' },
    { type: 'pull-request', at: at('02:40'), id: 'c', number: 9, url: 'https://github.com/org/repo/pull/9' },
    { type: 'sonar', at: at('03:00'), id: 'a', gate: 'ERROR', issues: 2 },
    { type: 'fix-started', at: at('03:10'), id: 'a', mode: 'fix', attempt: 1 },
    { type: 'sonar', at: at('03:20'), id: 'a', gate: 'OK', issues: 0, sha: 'def' },
    { type: 'bug-check', at: at('03:30'), id: 'a', tried: 8, caught: 3, onlyThisTest: 1, suiteSize: 4,
      example: { file: 'src/a.js', line: 3, before: 'return false;', after: 'return true;' } },
    { type: 'merged', at: at('04:00'), id: 'a', number: 10, url: 'https://github.com/org/repo/pull/10', sha: 'def', mode: 'fix' },
    { type: 'finished', at: at('04:10'), id: 'b', verdict: 'unfinished', reason: 'feature absent' },
    { type: 'error', at: at('04:20'), id: 'b', step: 'review', message: 'stopped' },
    { type: 'night-end', at: at('05:00') },
  ] });
  assert.equal(report.data.awake, '3 h 20 min');
  assert.equal(report.data.stops.length, 1);
  assert.equal(report.data.allSonarPassed, true);
  assert.match(report.html, /stopped 01:20, back 02:00/);
  assert.match(report.html, /3 h 20 min/);
  assert.match(report.html, /SonarQube passed every merged change/);
  assert.match(report.html, /restored test/);
  assert.doesNotMatch(report.html, /<script>alert/);
  assert.match(report.html, /src\/a\.js:3/);
  assert.match(report.html, /- return false;\n\+ return true;/);
  assert.match(report.html, /Check the expected value/);
  assert.match(report.html, /SonarQube refused restored test: 2 new issues\. Fixed and merged\./);
  assert.match(report.html, /4 other tests stayed green/);
  assert.match(report.html, /href="https:\/\/github\.com\/org\/repo\/pull\/9"/);
  assert.doesNotMatch(report.html, /href="https:\/\/example/);
  assert.match(report.markdown, /1 test is back at work/);
  assert.match(report.markdown, /SonarQube refused restored test/);
  assert.match(report.markdown, /Real bug exposed and fixed/);
});

test('headlines distinguish real fixes, unique catches, suite size, and model calls', () => {
  const planted = buildReport({ events: [
    { type: 'ran', id: 'one', file: 'a.test.js', line: 2, title: 'title one' },
    { type: 'bug-check', id: 'one', caught: 5, onlyThisTest: 3, suiteSize: 48, example: { before: 'old', after: 'new' } },
    { type: 'merged', id: 'one', mode: 'revive' },
    { type: 'ran', id: 'two', file: 'b.test.js', line: 3, title: 'title two' },
    { type: 'bug-check', id: 'two', caught: 2, onlyThisTest: 1 },
    { type: 'merged', id: 'two', mode: 'revive' },
    { type: 'judge-call', modelCalls: 2 },
    { type: 'judge-call', modelCalls: 3 },
  ] });
  assert.match(planted.html, /2 tests are back at work\. 2 of them catch bugs no other test catches\./);
  assert.match(planted.html, /48 other tests stayed green/);
  assert.equal(planted.data.modelAnswers, 5);
  assert.match(planted.html, /title one/);
  assert.doesNotMatch(planted.html, /one:/);

  const fixed = buildReport({ events: [
    { type: 'merged', id: 'fix', mode: 'fix' },
    { type: 'bug-check', id: 'fix', onlyThisTest: 9 },
  ] });
  assert.match(fixed.markdown, /1 test is back at work\. 1 of them exposed a real bug, now fixed\./);
  assert.equal(fixed.data.modelAnswers, 'not recorded');
});

test('decisions use the last hyphenated verdict and history is included in proof', () => {
  const report = buildReport({ events: [
    { type: 'ran', id: 'x', file: 'x.test.js', line: 7, title: 'Question test' },
    { type: 'judged', id: 'x', verdict: 'wrong-test', question: 'Review this expectation.' },
    { type: 'judged', id: 'x', verdict: 'revive' },
    { type: 'judged', id: 'y', verdict: 'unfinished', question: 'Build it?' },
    { type: 'ran', id: 'y', file: 'y.test.js', line: 8, title: 'Feature test' },
    { type: 'history', id: 'y', sentence: 'This was disabled for years.', offSince: '2016-10' },
    { type: 'merged', id: 'y', mode: 'revive' },
  ] });
  assert.equal(report.data.decisions.length, 1);
  assert.equal(report.data.decisions[0].question, 'Build it?');
  assert.match(report.markdown, /Feature test \(y.test.js:8\)/);
  assert.match(report.markdown, /This was disabled for years\. Off since October 2016\./);
  assert.match(report.html, /Build it\?/);
});

test('no merge uses the most common finished verdict and absent suite size stays unclaimed', () => {
  const report = buildReport({ events: [
    { type: 'finished', id: 'a', verdict: 'unfinished', reason: 'first' },
    { type: 'finished', id: 'b', verdict: 'wrong-test', reason: 'second' },
    { type: 'finished', id: 'c', verdict: 'unfinished', reason: 'third' },
  ] });
  assert.match(report.markdown, /Most finished tests were unfinished/);
  assert.equal(report.data.modelAnswers, 'not recorded');
  const example = buildReport({ events: [
    { type: 'ran', id: 'x', file: 'x.test.js', line: 4, title: 'Example test' },
    { type: 'bug-check', id: 'x', example: { file: 'x.test.js', line: 4, before: 'a', after: 'b' } },
    { type: 'merged', id: 'x', mode: 'revive' },
  ] });
  assert.match(example.html, /The rest of the suite stayed green/);
});

test('timeline labels, stopped gaps, close merges, and strongest six are rendered', () => {
  const events = [
    { type: 'night-start', at: at('00:00') },
    { type: 'merged', at: at('00:10'), id: 'a', mode: 'fix', sha: 'a' },
    { type: 'merged', at: at('00:11'), id: 'b', mode: 'revive', sha: 'b' },
    { type: 'process-start', at: at('01:00'), resumed: true },
    ...Array.from({ length: 6 }, (_, index) => ({
      type: 'merged', at: at(`0${index + 2}:00`), id: `test-${index}`, mode: 'revive',
    })),
  ];
  for (let index = 0; index < 8; index += 1) {
    events.push({
      type: 'ran', id: index === 0 ? 'a' : index === 1 ? 'b' : `test-${index - 2}`,
      file: 'same.test.js', line: index + 1, title: `Title ${index}`,
    });
  }
  const report = buildReport({ events });
  assert.match(report.html, /<line x1="[\d.]+" y1="20" x2="[\d.]+" y2="54"/);
  assert.match(report.html, /02:00/);
  assert.match(report.html, /<summary>2 more tests/);
  assert.match(report.html, /--page: #151917/);
  assert.match(report.html, /font-weight: 650/);
  assert.match(report.html, /fill: currentColor/);
  assert.doesNotMatch(report.html, /—/);
});

test('SonarQube refusal states whether a test was later merged', () => {
  const report = buildReport({ events: [
    { type: 'ran', id: 'x', file: 'x.test.js', line: 5, title: 'Sonar test' },
    { type: 'sonar', id: 'x', gate: 'ERROR', issues: 1 },
  ] });
  assert.match(report.html, /SonarQube refused Sonar test: 1 new issue\. Not merged\./);
  assert.match(report.markdown, /SonarQube refused Sonar test: 1 new issue\. Not merged\./);
});

test('empty night and non-https or unapproved links are safe', () => {
  const report = buildReport({ events: [
    { type: 'pull-request', id: 'a', number: 1, url: 'javascript:alert(1)' },
    { type: 'night-start', at: at('00:00') },
  ] });
  assert.match(report.markdown, /Nothing was merged tonight/);
  assert.match(report.html, /Nothing recorded/);
  assert.doesNotMatch(report.html, /href="javascript:/);
  const empty = buildReport();
  assert.match(empty.markdown, /not recorded/);
  assert.match(empty.html, /Timeline not recorded/);
});

test('one merge uses singular language and logs without night-end use last event', () => {
  const report = buildReport({ events: [
    { type: 'night-start', at: at('00:00') },
    { type: 'ran', at: at('00:30'), id: 'a', file: 'a.test.js', line: 3, title: 'one test' },
    { type: 'merged', at: at('01:00'), id: 'a', mode: 'revive' },
  ] });
  assert.match(report.markdown, /1 test is back at work/);
  assert.match(report.markdown, /one test \(a.test.js:3\)/);
  assert.equal(report.data.endTime, '01:00');
  assert.equal(report.data.awake, '1 h 0 min');
});

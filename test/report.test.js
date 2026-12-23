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
  assert.match(report.html, /Noticed 3 of 8 planted bugs, and no other test noticed it\./);
  assert.match(report.html, /href="https:\/\/github\.com\/org\/repo\/pull\/9"/);
  assert.doesNotMatch(report.html, /href="https:\/\/example/);
  assert.match(report.markdown, /1 test is back at work/);
  assert.match(report.markdown, /SonarQube refused restored test/);
  assert.match(report.markdown, /Noticed 3 of 8 planted bugs, and no other test noticed it\./);
});

test('headlines distinguish real fixes, unique catches, suite size, and model calls', () => {
  const planted = buildReport({ events: [
    { type: 'ran', id: 'one', file: 'a.test.js', line: 2, title: 'title one' },
    { type: 'bug-check', id: 'one', caught: 5, onlyThisTest: 3, suiteSize: 48, example: { before: 'old', after: 'new' } },
    { type: 'merged', id: 'one', mode: 'revive' },
    { type: 'ran', id: 'two', file: 'b.test.js', line: 3, title: 'title two' },
    { type: 'bug-check', id: 'two', caught: 2, onlyThisTest: 1 },
    { type: 'merged', id: 'two', mode: 'revive' },
    { type: 'judged', id: 'one', modelCalls: 2 },
    { type: 'reviewed', id: 'one', modelCalls: 3 },
  ] });
  assert.match(planted.html, /2 tests are back at work\. 2 of them catch planted bugs that no other test notices\./);
  assert.match(planted.html, /Noticed 5 of not recorded planted bugs, and no other test noticed it\./);
  assert.equal(planted.data.modelAnswers, 5);
  assert.match(planted.html, /title one/);
  assert.doesNotMatch(planted.html, /one:/);

  const fixed = buildReport({ events: [
    { type: 'merged', id: 'fix', mode: 'fix' },
    { type: 'bug-check', id: 'fix', onlyThisTest: 9 },
  ] });
  assert.match(fixed.markdown, /1 test is back at work\. 1 of them after a repair\./);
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
  assert.match(report.markdown, /Feature test \(line 8\)/);
  assert.match(report.markdown, /This was disabled for years\./);
  assert.match(report.html, /Build it\?/);
});

test('report corrections preserve quotes, format proof, and limit repeated diffs', () => {
  const events = [];
  for (let index = 0; index < 5; index += 1) {
    const id = `item-${index}`;
    events.push(
      { type: 'ran', id, file: index < 2 ? 'shared.test.js' : `test-${index}.js`, line: 53 + index, title: `Test ${index}` },
      { type: 'bug-check', id, caught: 3, tried: 8, onlyThisTest: 1, suiteSize: 3323,
        example: { file: index === 1 ? 'src/changed-0.js' : `src/changed-${index}.js`, line: 12,
          before: 'before();', after: 'after();' } },
      { type: 'merged', id, mode: 'revive' },
    );
  }
  events.push(
    { type: 'ran', id: 'decision', file: 'decision.test.js', line: 9, title: 'Decision test' },
    { type: 'judged', id: 'decision', verdict: 'wrong-test', question: 'Check this?', quote: '[1,2]' },
  );
  const report = buildReport({ events });
  assert.match(report.html, /5 of them catch planted bugs that no other test notices\./);
  assert.match(report.html, /Noticed 3 of 8 planted bugs, and no other test noticed it\./);
  assert.equal((report.html.match(/- before\(\);\n\+ after\(\);/g) ?? []).length, 2);
  assert.match(report.html, /src\/changed-2\.js:12<\/p><pre><code>- before\(\);\n\+ after\(\);/);
  assert.doesNotMatch(report.html, /src\/changed-3\.js:12<\/p><pre><code>/);
  assert.match(report.html, /<strong>Decision test · decision\.test\.js:9<\/strong><br>Check this\?<br><code>\[1,2\]<\/code>/);
  assert.match(report.markdown, /\*\*Decision test\*\*[\s\S]*Check this\?[\s\S]*`\[1,2\]`/);
  assert.match(report.markdown, /Noticed 3 of 8 planted bugs, and no other test noticed it\./);
  assert.equal((report.markdown.match(/- before\(\);\n  \+ after\(\);/g) ?? []).length, 2);
  assert.match(report.markdown, /src\/changed-2\.js:12\n  - before\(\);\n  \+ after\(\);/);
  assert.doesNotMatch(report.markdown, /src\/changed-3\.js:12\n  - before\(\);/);
  assert.match(report.html, /<h3 class="small">shared\.test\.js<\/h3><ul><li><strong>Test 0<\/strong> · line 53/);
  assert.match(report.markdown, /### shared\.test\.js\n- Test 0 \(line 53\)/);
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
  assert.match(example.html, /Noticed not recorded of not recorded planted bugs/);
});

test('contested verdicts, reach, history, model calls, Tirion changes, and watch details are reported', () => {
  const report = buildReport({ events: [
    { type: 'watching', at: at('04:10') },
    { type: 'ran', id: 'contested', file: 'test/x.js', line: 9, title: 'Two views' },
    { type: 'judged', id: 'contested', verdict: 'contested', answers: ['fix: reason one', 'wrong-test: reason two'], modelCalls: 2 },
    { type: 'finished', id: 'contested', verdict: 'contested' },
    { type: 'pull-request', id: 'pr', number: 7 },
    { type: 'ran', id: 'merged', file: 'test/m.js', line: 3, title: 'Guard test' },
    { type: 'history', id: 'merged', sentence: 'Disabled after a regression.' },
    { type: 'bug-check', id: 'merged', reach: 4 },
    { type: 'merged', id: 'merged', mode: 'revive' },
    { type: 'fix-started', id: 'merged', by: 'tirion' },
    { type: 'reviewed', id: 'merged', modelCalls: 1 },
    { type: 'looked', at: at('06:30') },
    { type: 'looked', at: at('06:30') },
    { type: 'finished', id: 'gone', verdict: 'gone' },
  ] });
  assert.equal(report.data.alone, 1);
  assert.equal(report.data.modelAnswers, 3);
  assert.match(report.html, /Which reading is right/);
  assert.ok(report.html.indexOf('Which reading is right') < report.html.indexOf('Review pull request 7'));
  assert.match(report.html, /<strong>Two views · test\/x\.js:9<\/strong><br>Which reading is right\?<br>fix: reason one<br>wrong-test: reason two/);
  assert.match(report.html, /The judges read it in two ways/);
  assert.match(report.html, /1 of them guards code that no other test runs/);
  assert.match(report.html, /Disabled after a regression/);
  assert.match(report.html, /Runs 4 lines that no other test runs/);
  assert.match(report.html, /Tirion wrote 1 change/);
  assert.match(report.html, /Kept watch from 04:10 to 06:30, looked 2 times/);
  assert.doesNotMatch(report.html, /gone/);
  assert.match(report.markdown, /fix: reason one[\s\S]*wrong-test: reason two/);
  assert.match(report.markdown, /Runs 4 lines that no other test runs/);
  assert.match(report.markdown, /Kept watch from 04:10 to 06:30, looked 2 times/);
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
  assert.match(report.markdown, /one test \(line 3\)/);
  assert.equal(report.data.endTime, '01:00');
  assert.equal(report.data.awake, '1 h 0 min');
});

test('reports repairs, built parser examples, readable decisions, and capped verdict groups', () => {
  const events = [
    { type: 'ran', id: 'revive', file: 'test/revive.js', line: 2, title: 'Restored test' },
    { type: 'merged', id: 'revive', mode: 'revive' },
    { type: 'ran', id: 'fix', file: 'test/fix.js', line: 4, title: 'Repaired test' },
    { type: 'judged', id: 'fix', verdict: 'fix', why: 'The parser returned the wrong value.' },
    { type: 'bug-check', id: 'fix', caught: 1, tried: 1, onlyThisTest: 1,
      example: { file: 'dist/parser.js', line: 8, before: 'return 2;', after: 'return 1;' } },
    { type: 'merged', id: 'fix', mode: 'fix' },
    { type: 'ran', id: 'choice', file: 'test/choice.js', line: 6, title: 'Review join expectation' },
    { type: 'judged', id: 'choice', verdict: 'contested', question: 'Should this expectation change?',
      answers: ['wrong-test: the feature is unsupported.', 'unproven: the quote is not in the test.'], quote: 'a `quoted` line' },
    ...Array.from({ length: 9 }, (_, index) => [
      { type: 'ran', id: `off-${index}`, file: 'test/off.js', line: index + 10, title: `Off test ${index}` },
      { type: 'finished', id: `off-${index}`, verdict: 'unproven', reason: 'A long reason '.repeat(20) },
    ]).flat(),
    { type: 'finished', id: 'wrong', verdict: 'wrong-test', reason: 'Expected behavior does not match the contract.' },
  ];
  const report = buildReport({ target: { builtFile: 'dist/parser.js' }, events });
  assert.match(report.markdown, /2 tests are back at work\. 1 of them after a repair\./);
  assert.ok(report.markdown.indexOf('Repaired test') < report.markdown.indexOf('Restored test'));
  assert.match(report.markdown, /in the built parser/);
  assert.doesNotMatch(report.markdown, /return 2;/);
  assert.match(report.markdown, /``a `quoted` line``/);
  assert.match(report.markdown, /### Not enough proof[\s\S]*and 4 more in the log/);
  assert.match(report.html, /<h3>The test itself looks wrong<\/h3>/);
  assert.match(report.html, /and 4 more in the log/);
  assert.match(report.markdown, /The parser returned the wrong value\./);
  const reason = report.markdown.match(/Off test 0 \(test\/off\.js:10\): (.*)/)?.[1];
  assert.ok(reason.length <= 160);
  assert.doesNotMatch(reason, /\\s$/);
});

test('refusals are grouped by what a person needs to know', () => {
  const refused = (by, reason) => ({ type: 'refused', id: 'x', by, reasons: [reason] });
  const { markdown } = buildReport({ events: [
    refused('referee', 'The test itself: fails.\nAssertionError: a'), refused('referee', 'The test itself: fails.\nTypeError: b'),
    refused('reviewer', 'only works for this one test'), refused('referee', 'Regressions: one, two, three'),
  ] });
  assert.match(markdown, /Sent back 2 changes: the test still did not pass\./);
  assert.match(markdown, /Sent back 1 change: the reviewer did not trust the change\./);
  assert.match(markdown, /Sent back 1 change: other tests broke\./);
  assert.doesNotMatch(markdown, /AssertionError|one, two, three/);
});

test('says in words what sonarqube refused', () => {
  const { markdown, html } = buildReport({ events: [
    { type: 'ran', id: 'x', title: 'joins', file: 'test/a.js', line: 1, verdict: 'fails' },
    { type: 'sonar', id: 'x', gate: 'ERROR', issues: [], failed: ['new_duplicated_lines_density 5.0, limit 3'] },
  ] });
  for (const text of [markdown, html]) assert.match(text, /SonarQube refused joins: copied lines in percent 5\.0, limit 3\. Not merged\./);
});

test('a repair that was given up leaves its question, and one refusal counts once', () => {
  const events = [
    { type: 'ran', id: 'a', file: 'test/a.js', line: 3, title: 'left and right' },
    { type: 'refused', id: 'a', by: 'reviewer', reasons: ['one', 'two', 'three'] },
    { type: 'fix-ended', id: 'a', attempt: 3, status: 'completed', forPerson: 'May the test ignore the row order?' },
    { type: 'finished', id: 'a', verdict: 'unproven', reason: 'x' },
  ];
  const { data, markdown, html } = buildReport({ events, target: { name: 'tiny' } });
  assert.equal(data.refusals[0].count, 1);
  assert.match(markdown, /May the test ignore the row order\?/);
  assert.match(html, /May the test ignore the row order\?/);
});

test('crews that wait together are one wait, with its real length', () => {
  const limit = 'error: quota exhausted; resets in 30m\n  next: tirion --resume abc';
  const report = buildReport({ events: [
    { type: 'night-start', at: at('00:00') },
    { type: 'paused', at: at('01:00'), reason: limit, until: Date.parse(at('01:15')) },
    { type: 'paused', at: at('01:02'), reason: limit, until: Date.parse(at('01:17')) },
    { type: 'continued', at: at('01:15') },
    { type: 'paused', at: at('01:16'), reason: limit, until: Date.parse(at('01:31')) },
    { type: 'continued', at: at('01:17') },
    { type: 'continued', at: at('01:31') },
    { type: 'night-end', at: at('03:00') },
  ] });
  assert.equal(report.data.waits.length, 1);
  assert.equal(report.data.awake, '2 h 29 min');
  assert.match(report.markdown, /- Waited from 01:00 to 01:31: the model plan's allowance was used up\./);
  assert.doesNotMatch(report.html + report.markdown, /--resume/);
});

test('tests of one file that ask the same thing are one question, and the most useful one comes first', () => {
  const given = (id, line) => [
    { type: 'ran', id, file: 'test/a.js', line, title: id },
    { type: 'fix-ended', id, forPerson: 'decide whether the option may be reset.' },
    { type: 'refused', id, by: 'referee', reasons: ['Regressions: b'] },
    { type: 'finished', id, verdict: 'unproven', reason: 'Regressions: b' },
  ];
  const report = buildReport({ events: [
    { type: 'ran', id: 'x', file: 'test/x.js', line: 1, title: 'x' },
    { type: 'judged', id: 'x', verdict: 'wrong-test', question: 'Is this right?' },
    ...given('one', 1), ...given('two', 2),
    { type: 'ran', id: 'h', file: 'test/h.js', line: 1, title: 'h' },
    { type: 'fix-ended', id: 'h', forPerson: 'decide whether no check is enough.' },
    { type: 'finished', id: 'h', verdict: 'unproven', reason: 'The test itself: hollow.' },
  ] });
  assert.deepEqual(report.data.decisions.map((item) => item.question), ['Decide whether the option may be reset.', 'Is this right?']);
  assert.match(report.markdown, /test\/a\.js:1, the same for 1 more test in this file/);
  assert.match(report.markdown, /- one \(test\/a\.js:1\): other tests broke/);
});

test('a branch that fails although every change passed is reported', () => {
  const report = (gate) => buildReport({ events: [{ type: 'branch-gate', gate, failed: ['new_duplicated_lines_density 5.2, limit 3'] }] });
  const words = /SonarQube does not pass the branch as a whole: copied lines in percent 5\.2, limit 3\./;
  assert.match(report('ERROR').markdown, words);
  assert.match(report('ERROR').html, words);
  assert.doesNotMatch(report('OK').markdown, words);
});

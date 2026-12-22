import test from 'node:test';
import assert from 'node:assert/strict';
import { bugCheck } from '../src/bugcheck.js';

const candidate = (id, line, kind = 'operator') => ({ id, line, kind });

test('counts caught mutants and stops when wanted are caught only by the named test', async () => {
  const seenSuite = [];
  const result = await bugCheck({
    candidates: [candidate('a', 1), candidate('b', 2), candidate('c', 3)],
    runTest: async () => 'fail',
    runSuite: async (mutant) => { seenSuite.push(mutant.id); return 'pass'; },
    wanted: 2,
  });
  assert.deepEqual(seenSuite, ['a', 'b']);
  assert.equal(result.tried, 2);
  assert.equal(result.caught, 2);
  assert.equal(result.onlyThisTest, 2);
  assert.equal(result.proven, true);
});

test('inconclusive test results do not count as caught and suite runs only on fail', async () => {
  const suiteCalls = [];
  const statuses = ['timeout', 'error', 'pass'];
  const result = await bugCheck({
    candidates: statuses.map((_, index) => candidate(String(index), index)),
    runTest: async (mutant) => statuses[Number(mutant.id)],
    runSuite: async (mutant) => { suiteCalls.push(mutant.id); return 'fail'; },
    wanted: 2,
  });
  assert.equal(result.inconclusive, 2);
  assert.equal(result.caught, 0);
  assert.equal(result.proven, false);
  assert.deepEqual(suiteCalls, []);
});

test('suite failures mean another test caught it; suite timeout and error are too strong to tell', async () => {
  const suites = ['fail', 'timeout', 'error'];
  const result = await bugCheck({
    candidates: suites.map((_, index) => candidate(String(index), index)),
    runTest: async () => 'fail',
    runSuite: async (mutant) => suites[Number(mutant.id)],
    wanted: 4,
  });
  assert.equal(result.caught, 3);
  assert.equal(result.onlyThisTest, 0);
  assert.equal(result.tooStrongToTell, 2);
  assert.equal(result.results[0].suite, 'fail');
});

test('selects across lines and kinds, limits attempts, and exhausts without a proof', async () => {
  const candidates = [
    candidate('a', 1, 'x'), candidate('b', 1, 'x'), candidate('c', 1, 'y'),
    candidate('d', 2, 'x'), candidate('e', 2, 'y'), candidate('f', 3, 'z'),
  ];
  const attempted = [];
  const result = await bugCheck({
    candidates,
    max: 4,
    wanted: 1,
    runTest: async (mutant) => { attempted.push(mutant.id); return 'pass'; },
    runSuite: async () => 'pass',
  });
  assert.equal(result.tried, 4);
  assert.deepEqual(attempted, ['a', 'e', 'f', 'b']);
  assert.equal(result.proven, false);
  assert.equal(result.results.length, 4);
});

test('max can be zero and default max and wanted are applied', async () => {
  const empty = await bugCheck({ candidates: [candidate('a', 1)], runTest: async () => 'fail', runSuite: async () => 'pass', max: 0 });
  assert.equal(empty.tried, 0);
  const many = Array.from({ length: 15 }, (_, index) => candidate(String(index), index));
  const defaulted = await bugCheck({ candidates: many, runTest: async () => 'pass', runSuite: async () => 'pass' });
  assert.equal(defaulted.tried, 12);
  assert.equal(defaulted.proven, false);
});

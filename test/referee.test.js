import test from 'node:test';
import assert from 'node:assert/strict';
import { referee } from '../src/referee.js';

function stageDeps(diff = { ok: true, reasons: [] }, namedVerdict = 'passes', regressionList = [], proven = true) {
  const calls = [];
  const deps = {
    changes: async () => { calls.push('diff'); return { files: [] }; },
    snapshots: async () => ({ before: new Map([['test/a.js', 'base source']]), after: new Map() }),
    checkDiff: () => diff,
    run: async (argv) => { calls.push('build'); assert.equal(argv[0], 'bwrap'); return { code: 0 }; },
    runNamed: async (options) => { calls.push(`named:${options.times}`); assert.equal(options.sandbox, undefined); return { verdict: namedVerdict }; },
    runSuite: async () => { calls.push('suite'); return { passed: new Set(['test > ok']) }; },
    regressions: () => { calls.push('regressions'); return regressionList; },
    linesOnlyThisTestRuns: async ({ root, file, before }) => { assert.equal(root, params.dir); assert.equal(file, params.skip.file); assert.equal(before, 'base source'); return { lines: new Set([4]), onlyGenerated: true }; },
    mutants: () => [{ id: 'm', line: 4 }],
    applyMutant: () => 'a;\nb;\nc;\nbroken;',
    readBuilt: async () => 'a;\nb;\nc;\nd;',
    writeBuilt: async () => {},
    bugCheck: async ({ runTest, runSuite: suite, max }) => {
      assert.equal(max, 8);
      calls.push('bugCheck');
      await runTest({ id: 'm', line: 4 });
      await suite({ id: 'm' });
      return { proven, caught: proven ? 1 : 0 };
    },
  };
  return { calls, deps };
}

const params = { dir: '/tmp/work', skip: { file: 'test/a.js', title: 'named', parents: [] }, target: { build: ['build'], builtFile: 'dist/app.js', env: {}, timeoutMs: 10 }, mode: 'fix', base: 'abc', baseline: { passed: new Set(['test > ok']) } };

test('referee runs stages in order and returns bug-check proof', async () => {
  const { calls, deps } = stageDeps();
  const result = await referee({ ...params, deps });
  assert.equal(result.ok, true);
  assert.equal(result.bugCheck.suiteSize, 1);
  assert.equal(result.bugCheck.example, null);
  assert.equal(result.bugCheck.onlyGenerated, true);
  assert.deepEqual(calls, ['diff', 'build', 'named:5', 'suite', 'regressions', 'bugCheck', 'named:1', 'suite', 'regressions']);
});

test('referee allows uses-expect and forwards only coverage lines to mutants', async () => {
  const { deps } = stageDeps();
  deps.runNamed = async () => ({ verdict: 'uses-expect' });
  let mutationOptions;
  deps.mutants = (_source, _file, options) => { mutationOptions = options; return [{ id: 'm', line: 4 }]; };
  const result = await referee({ ...params, deps });
  assert.equal(result.ok, true);
  assert.deepEqual([...mutationOptions.lines], [4]);
  assert.equal(result.bugCheck.onlyGenerated, true);
});

test('referee returns an only-test mutant example and clean suite size', async () => {
  const { deps } = stageDeps();
  deps.runNamed = async ({ times }) => ({ verdict: times === 5 ? 'passes' : 'fails' });
  const result = await referee({ ...params, deps });
  assert.equal(result.ok, true);
  assert.equal(result.bugCheck.suiteSize, 1);
  assert.deepEqual(result.bugCheck.example, { file: 'dist/app.js', line: 4, before: 'd;', after: 'broken;' });
});

test('referee counts unparsable planted code as error without running the named test', async () => {
  const { deps } = stageDeps();
  deps.applyMutant = () => 'const =';
  let namedRuns = 0;
  deps.runNamed = async ({ times }) => {
    namedRuns += 1;
    return { verdict: 'passes' };
  };
  let plantedVerdict;
  deps.bugCheck = async ({ runTest }) => {
    plantedVerdict = await runTest({ id: 'bad', line: 1 });
    return { proven: false };
  };
  const result = await referee({ ...params, deps });
  assert.equal(plantedVerdict, 'error');
  assert.equal(namedRuns, 1);
  assert.equal(result.ok, false);
});

test('referee retries transient suite losses and reports them as unsteady', async () => {
  const { deps } = stageDeps();
  let suiteRuns = 0;
  deps.runSuite = async () => {
    suiteRuns += 1;
    return { passed: new Set(suiteRuns === 1 ? [] : ['test > ok']) };
  };
  deps.regressions = (_before, after) => after.passed.size ? [] : ['test > ok'];
  const result = await referee({ ...params, deps });
  assert.equal(result.ok, true);
  assert.deepEqual(result.bugCheck.unsteady, ['test > ok']);
});

test('planted bug is a regression only when the same suite loss repeats', async () => {
  const { deps } = stageDeps();
  let suiteRuns = 0;
  deps.runSuite = async () => {
    suiteRuns += 1;
    return { passed: new Set(suiteRuns === 2 ? [] : ['test > ok']) };
  };
  deps.regressions = (_before, after) => after.passed.size ? [] : ['test > ok'];
  const result = await referee({ ...params, deps });
  assert.equal(result.ok, true);
  assert.equal(suiteRuns, 3);
  assert.deepEqual(result.bugCheck.unsteady, ['test > ok']);
});

test('referee stops at the first failed stage', async () => {
  for (const [options, expected] of [
    [stageDeps({ ok: false, reasons: ['diff rejected'] }), ['diff']],
    [stageDeps({ ok: true, reasons: [] }, 'fails'), ['diff', 'build', 'named:5']],
    [stageDeps({ ok: true, reasons: [] }, 'passes', ['gone']), ['diff', 'build', 'named:5', 'suite', 'regressions', 'suite', 'regressions']],
  ]) {
    const { calls, deps } = options;
    const result = await referee({ ...params, deps });
    assert.equal(result.ok, false);
    assert.deepEqual(calls, expected);
  }
});

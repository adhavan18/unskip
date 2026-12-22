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
    linesOnlyThisTestRuns: async ({ root, file, before }) => { assert.equal(root, params.dir); assert.equal(file, params.skip.file); assert.equal(before, 'base source'); return { lines: new Set([4]), onlyGenerated: true, scope: 'file', reach: undefined }; },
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

const params = { dir: '/tmp/work', skip: { file: 'test/a.js', title: 'named', parents: [] }, target: { build: ['build'], builtFile: 'dist/app.js', env: {}, timeoutMs: 10, testDir: 'test' }, mode: 'setup', base: 'abc', baseline: { passed: new Set(['test > ok']) } };

test('referee runs stages in order and returns bug-check proof', async () => {
  const { calls, deps } = stageDeps();
  const result = await referee({ ...params, deps });
  assert.equal(result.ok, true);
  assert.equal(result.bugCheck.suiteSize, 1);
  assert.equal(result.bugCheck.example, null);
  assert.equal(result.bugCheck.onlyGenerated, true);
  assert.equal(result.bugCheck.scope, 'file');
  assert.equal(result.bugCheck.reach, undefined);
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

test('referee maps a unique long bundled line back to product source', async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'unskip-referee-location-'));
  try {
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, 'src/product.js'), 'const value = 1;\n');
    const { deps } = stageDeps();
    deps.linesOnlyThisTestRuns = async () => ({ lines: new Set([4]), onlyGenerated: false });
    deps.readBuilt = async () => 'a;\nb;\nc;\nconst value = 1;';
    deps.applyMutant = () => 'a;\nb;\nc;\nconst value = 2;';
    deps.runNamed = async ({ times }) => ({ verdict: times === 5 ? 'passes' : 'fails' });
    const result = await referee({ ...params, dir, target: { ...params.target, productPaths: ['src'] }, deps });
    assert.deepEqual(result.bugCheck.example, { file: 'src/product.js', line: 1, before: 'const value = 1;', after: 'const value = 2;' });
  } finally { await rm(dir, { recursive: true, force: true }); }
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
  deps.bugCheck = async ({ runTest, firstCatch }) => {
    if (firstCatch) return { proven: false, tried: 0 };
    plantedVerdict = await runTest({ id: 'bad', line: 1 });
    return { proven: false, tried: 1 };
  };
  deps.linesThisTestRuns = async () => new Set();
  const result = await referee({ ...params, deps });
  assert.equal(plantedVerdict, 'error');
  assert.equal(namedRuns, 1);
  assert.equal(result.ok, false);
  assert.deepEqual(result.reasons, ['It noticed none of the 1 bugs we planted.']);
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
  assert.deepEqual(result.unsteady, ['test > ok']);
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
  const baseline = { passed: new Set(['a', 'b', 'c', 'd', 'e']) };
  const result = await referee({ ...params, baseline, deps });
  assert.equal(result.ok, true);
  assert.equal(suiteRuns, 3);
  assert.deepEqual(result.unsteady, ['test > ok']);
  assert.deepEqual(result.bugCheck.unsteady, ['test > ok']);
});

test('referee counts a suite-wide mutant loss without rerunning the suite', async () => {
  const { deps } = stageDeps();
  const baseline = { passed: new Set(['a', 'b', 'c', 'd', 'e']) };
  let suiteRuns = 0;
  deps.runSuite = async () => {
    suiteRuns += 1;
    return { passed: new Set(suiteRuns === 1 ? [...baseline.passed] : ['a', 'b', 'c']) };
  };
  deps.regressions = (_before, after) => [...baseline.passed].filter((item) => !after.passed.has(item));
  deps.runNamed = async ({ times }) => ({ verdict: times === 5 ? 'passes' : 'fails' });
  const result = await referee({ ...params, baseline, deps });
  assert.equal(suiteRuns, 2);
  assert.equal(result.ok, true);
});

test('referee rejects an untrusted baseline below 90 percent passing', async () => {
  const { deps, calls } = stageDeps();
  await assert.rejects(referee({ ...params, baseline: { passed: new Set(['one', 'two', 'three', 'four']), failed: new Set(['bad']) }, deps }), /The project's own tests do not pass; build it first/);
  assert.deepEqual(calls, []);
});

test('referee uses suite lines only when product files did not change and carries reach metadata', async () => {
  const { deps } = stageDeps();
  const baseline = { passed: new Set(['test > ok']), lines: new Set([1, 2]) };
  deps.changes = async () => ({ files: [{ path: 'test/a.js', status: 'M', added: 1, removed: 0 }] });
  let suppliedLines;
  deps.linesOnlyThisTestRuns = async ({ suiteLines }) => {
    suppliedLines = suiteLines;
    return { lines: new Set([4]), onlyGenerated: false, scope: 'suite', reach: 1 };
  };
  deps.bugCheck = async () => ({ proven: true });
  const result = await referee({ ...params, baseline, deps });
  assert.equal(suppliedLines, baseline.lines);
  assert.equal(result.bugCheck.scope, 'suite');
  assert.equal(result.bugCheck.reach, 1);
});

test('referee falls back to file coverage when suite lines have no possible bug', async () => {
  const { deps } = stageDeps();
  const baseline = { passed: new Set(['test > ok']), lines: new Set([1, 2]) };
  deps.changes = async () => ({ files: [{ path: 'test/a.js', status: 'M', added: 1, removed: 0 }] });
  const scopes = [];
  deps.linesOnlyThisTestRuns = async ({ suiteLines }) => {
    scopes.push(suiteLines ? 'suite' : 'file');
    return suiteLines
      ? { lines: new Set([1]), onlyGenerated: false, scope: 'suite', reach: 3 }
      : { lines: new Set([4]), onlyGenerated: false, scope: 'file' };
  };
  deps.mutants = (_source, _file, { lines }) => lines.has(1) ? [] : [...lines].map((line) => ({ id: String(line), line }));
  deps.bugCheck = async ({ candidates }) => { assert.deepEqual(candidates.map(({ line }) => line), [4]); return { proven: true }; };
  const result = await referee({ ...params, baseline, deps });
  assert.deepEqual(scopes, ['suite', 'file']);
  assert.equal(result.bugCheck.scope, 'file');
  assert.equal(result.bugCheck.reach, 3);
});

test('referee counts a mutant breaking over 20 percent of the suite without making it the example', async () => {
  const { deps } = stageDeps();
  const baseline = { passed: new Set(Array.from({ length: 10 }, (_, index) => `test ${index}`)) };
  deps.runNamed = async ({ times }) => ({ verdict: times === 5 ? 'passes' : 'fails' });
  let suiteRuns = 0;
  deps.runSuite = async () => {
    suiteRuns += 1;
    return { passed: suiteRuns === 1 ? baseline.passed : new Set(['test 0', 'test 1', 'test 2', 'test 3', 'test 4', 'test 5', 'test 6', 'test 7']) };
  };
  deps.regressions = (_before, after) => [...baseline.passed].filter((item) => !after.passed.has(item));
  deps.bugCheck = async ({ runTest, runSuite: suite }) => {
    assert.equal(await runTest({ id: 'wide', line: 4 }), 'fail');
    assert.equal(await suite({ id: 'wide' }), 'fail');
    return { proven: true, caught: 1, tried: 1 };
  };
  const result = await referee({ ...params, baseline, deps });
  assert.equal(result.bugCheck.caught, 1);
  assert.equal(result.bugCheck.example, null);
});

test('referee does not use suite line numbers when product files changed', async () => {
  const { deps } = stageDeps();
  deps.changes = async () => ({ files: [{ path: 'src/product.js', status: 'M', added: 1, removed: 0 }] });
  let suppliedLines = 'unset';
  deps.linesOnlyThisTestRuns = async ({ suiteLines }) => {
    suppliedLines = suiteLines;
    return { lines: new Set([4]), onlyGenerated: false };
  };
  deps.bugCheck = async () => ({ proven: true });
  await referee({ ...params, baseline: { ...params.baseline, lines: new Set([1]) }, deps });
  assert.equal(suppliedLines, undefined);
});

test('referee accepts a trusted baseline despite its recorded failures', async () => {
  const { deps } = stageDeps();
  const result = await referee({ ...params, baseline: { passed: new Set(['test > ok']), failed: new Set(['bad']), trusted: true }, deps });
  assert.equal(result.ok, true);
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

test('a repair is proven by taking it out again, no bug is planted', async () => {
  const { calls, deps } = stageDeps();
  deps.changes = async () => ({ files: [{ path: 'src/a.js' }, { path: 'test/a.js' }] });
  let taken;
  deps.withoutRepair = async ({ files }) => { taken = files.map((file) => file.path); return 'fails'; };
  const good = await referee({ ...params, mode: 'fix', deps });
  assert.equal(good.ok, true);
  assert.deepEqual(taken, ['src/a.js']);
  assert.equal(good.bugCheck.scope, 'repair');
  assert.equal(calls.includes('bugCheck'), false);
  deps.withoutRepair = async () => 'passes';
  const useless = await referee({ ...params, mode: 'fix', deps });
  assert.equal(useless.ok, false);
  assert.match(useless.reasons[0], /should fail, but it is: passes/);
  deps.changes = async () => ({ files: [{ path: 'test/a.js' }] });
  deps.withoutRepair = async () => 'fails';
  assert.equal((await referee({ ...params, mode: 'fix', deps })).ok, false);
});

function nothingOfItsOwn(message) {
  const { deps } = stageDeps();
  delete deps.bugCheck;
  deps.linesOnlyThisTestRuns = async () => ({ lines: new Set(), onlyGenerated: false, scope: 'file' });
  deps.linesThisTestRuns = async () => new Set([2]);
  deps.mutants = (_source, _file, { lines }) => [...lines].map((line) => ({ id: `m${line}`, line, kind: 'comparison' }));
  deps.runNamed = async ({ times }) => (times === 5 ? { verdict: 'passes' } : { verdict: 'fails', runs: [{ message }] });
  return deps;
}

test('a test like its neighbour gets bugs on its own path', async () => {
  const result = await referee({ ...params, deps: nothingOfItsOwn('AssertionError: 2 is not 3') });
  assert.equal(result.ok, true);
  assert.equal(result.bugCheck.scope, 'path');
  assert.equal(result.bugCheck.caught, 1);
});

test('on that path a crash is no proof, an assertion has to notice', async () => {
  const result = await referee({ ...params, deps: nothingOfItsOwn('TypeError: x is undefined') });
  assert.equal(result.ok, false);
  assert.deepEqual(result.reasons, ['It noticed none of the 1 bugs we planted.']);
});

test('says so when there is no place for a bug', async () => {
  const deps = nothingOfItsOwn('');
  deps.linesThisTestRuns = async () => new Set();
  const result = await referee({ ...params, deps });
  assert.deepEqual(result.reasons, ['We found no place to plant a bug for it.']);
});

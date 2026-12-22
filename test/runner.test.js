import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findSkips } from '../src/scout.js';
import { runNamed, runSkip } from '../src/runner.js';

const bun = process.env.UNSKIP_TEST_BUN;
if (!bun) throw new Error('UNSKIP_TEST_BUN must name the Bun binary to run runner tests');
try { await access(bun); } catch { throw new Error(`UNSKIP_TEST_BUN does not point to an executable Bun binary: ${bun}`); }

async function fixture(source, times = 1) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-runner-'));
  await mkdir(path.join(root, 'test'));
  const file = path.join(root, 'test', 'fixture.js');
  await writeFile(file, source);
  const skip = findSkips(source, 'test/fixture.js')[0];
  try {
    const result = await runSkip({ root, skip, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times, sandbox: false });
    return { result, file, root };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

test('runner classifies pass, hollow, and fail', async () => {
  for (const [source, verdict] of [
    ["import { test, expect } from 'bun:test'; test.skip('target', () => expect(1).toBe(1));", 'uses-expect'],
    ["import { test } from 'bun:test'; test.skip('target', () => {});", 'hollow'],
    ["import { test } from 'bun:test'; test.skip('target', () => { if (true) {} });", 'hollow'],
    ["import { test, expect } from 'bun:test'; test.skip('target', () => expect(1).toBe(2));", 'fails'],
  ]) {
    const { result, root } = await fixture(source);
    assert.equal(result.verdict, verdict, JSON.stringify(result));
    if (verdict === 'uses-expect') assert.equal(result.runs[0].assertions, null);
    if (verdict === 'fails') assert.match(result.runs[0].message, /Expected: 2/);
    await rm(root, { recursive: true, force: true });
  }
});

test('runNamed runs the on-disk test and classifies skipped tests as not-run', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-named-'));
  const source = "import { test, expect } from 'bun:test'; test('target', () => expect(1).toBe(1));";
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test', 'fixture.js'), source);
    const named = { id: 'live', file: 'test/fixture.js', title: 'target', parents: [], line: 1, endLine: 1 };
    const result = await runNamed({ root, skip: named, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times: 1, sandbox: false });
    assert.equal(result.runs[0].outcome, 'pass', JSON.stringify(result));
    assert.equal(await readFile(path.join(root, 'test', 'fixture.js'), 'utf8'), source);
    const skippedSource = "import { test } from 'bun:test'; test.skip('target', () => {});";
    await writeFile(path.join(root, 'test', 'fixture.js'), skippedSource);
    const skipped = findSkips(skippedSource, 'test/fixture.js')[0];
    const notRun = await runNamed({ root, skip: skipped, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times: 1, sandbox: false });
    assert.equal(notRun.runs[0].outcome, 'unreachable', JSON.stringify(notRun));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runner classifies nonzero process after a passing junit case as broken-file', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-broken-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test', 'fixture.js'), "import { test, expect } from 'bun:test'; test('target', () => expect(1).toBe(1)); process.exitCode = 1;");
    const named = { id: 'live', file: 'test/fixture.js', title: 'target', parents: [], line: 1, endLine: 1 };
    const result = await runNamed({ root, skip: named, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times: 1, sandbox: false });
    assert.equal(result.runs[0].outcome, 'broken-file', JSON.stringify(result));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runner reports skipped or conditional tests absent from junit as unreachable', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-unreachable-'));
  try {
    await mkdir(path.join(root, 'test'));
    const source = "import { test } from 'bun:test'; if (false) test.skip('target', () => {});";
    await writeFile(path.join(root, 'test', 'fixture.js'), source);
    const skip = findSkips(source, 'test/fixture.js')[0];
    const result = await runSkip({ root, skip, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times: 1, sandbox: false });
    assert.equal(result.verdict, 'unreachable', JSON.stringify(result));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runner reports a passing named test and the failed neighbour by name', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-neighbour-'));
  try {
    await mkdir(path.join(root, 'test'));
    const source = "import { test, expect } from 'bun:test'; test('target', () => expect(1).toBe(1)); test('neighbour', () => expect(1).toBe(2));";
    await writeFile(path.join(root, 'test', 'fixture.js'), source);
    const named = { id: 'live', file: 'test/fixture.js', title: 'target', parents: [], line: 1, endLine: 1 };
    const result = await runNamed({ root, skip: named, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times: 1, sandbox: false });
    assert.equal(result.verdict, 'breaks-neighbour', JSON.stringify(result));
    assert.match(result.runs[0].message, /neighbour/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('whole skipped suites are reported without running', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-whole-suite-'));
  try {
    const source = "describe.skip('block', () => { test('a', () => {}); test('b', () => {}); });";
    await writeFile(path.join(root, 'fixture.js'), source);
    const suite = findSkips(source, 'fixture.js').find((item) => item.kind === 'suite');
    const result = await runSkip({ root, skip: suite, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, sandbox: false });
    assert.deepEqual(result, { id: suite.id, runs: [], verdict: 'whole-block', tests: 2 });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runner handles flaky results, nested suites and duplicate titles and removes copies', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-runner-'));
  const file = path.join(root, 'fixture.js');
  const source = "import { test, describe, expect } from 'bun:test'; describe.skip('outer', () => { test.skip('same', () => expect(1).toBe(2)); test.skip('same', () => expect(1).toBe(1)); });";
  try {
    await writeFile(file, source);
    const skips = findSkips(source, 'fixture.js');
    const result = await runSkip({ root, skip: skips[2], target: { command: [bun, 'test'], env: {}, timeoutMs: 10000 }, times: 3, sandbox: false });
    assert.equal(result.verdict, 'uses-expect', JSON.stringify(result));
    assert.equal(result.runs[0].assertions, null);
    await assert.rejects(readFile(path.join(root, `fixture.unskip-${skips[2].id}.js`)));
    assert.equal(skips.length, 3);
    const brokenSkip = skips[0];
    const missingBinary = await runSkip({ root, skip: brokenSkip, target: { command: ['/missing-bun'], env: {}, timeoutMs: 1000 }, times: 1, sandbox: false });
    assert.equal(missingBinary.verdict, 'whole-block');
    await assert.rejects(readFile(path.join(root, `fixture.unskip-${brokenSkip.id}.js`)));
  } finally { await rm(root, { recursive: true, force: true }); }
});

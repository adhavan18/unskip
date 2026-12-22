import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { history, sentence } from '../src/history.js';
import { findSkips, findTests } from '../src/scout.js';
import { createHash } from 'node:crypto';
import { run } from '../src/exec.js';
import { prepareReleases } from '../src/releases.js';
import { runNamed } from '../src/runner.js';

const bun = process.env.UNSKIP_TEST_BUN;
if (!bun) throw new Error('UNSKIP_TEST_BUN must name the Bun binary to run history tests');
try { await access(bun); } catch { throw new Error(`UNSKIP_TEST_BUN does not point to an executable Bun binary: ${bun}`); }

const versions = Array.from({ length: 8 }, (_, i) => ({ version: `1.${i}.0`, date: `201${i}-03-01`, dir: null }));
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-history-test-'));
  await mkdir(path.join(root, 'test'));
  await writeFile(path.join(root, 'test', 'case.js'), 'test switched on');
  await writeFile(path.join(root, 'package.json'), '{}');
  await mkdir(path.join(root, 'node_modules'));
  await mkdir(path.join(root, 'dist'));
  await writeFile(path.join(root, 'dist', 'built.js'), 'release');
  return root;
}

test('history classifies all shapes and unknown outcomes', async () => {
  for (const [values, shape] of [
    [Object.fromEntries(versions.map((x) => [x.version, 'pass'])), 'always-passed'],
    [Object.fromEntries(versions.map((x) => [x.version, 'fail'])), 'never-passed'],
    [Object.fromEntries(versions.map((x) => [x.version, x.version < '1.4.0' ? 'fail' : 'pass'])), 'started-passing'],
    [Object.fromEntries(versions.map((x) => [x.version, x.version < '1.4.0' ? 'pass' : 'fail'])), 'stopped-passing'],
    [Object.fromEntries(versions.map((x) => [x.version, x.version === '1.1.0' ? 'fail' : 'pass'])), 'mixed'],
    [{ '1.0.0': 'unusable', '1.1.0': 'pass' }, 'unknown'],
  ]) {
    const root = await fixture();
    try {
      const result = await history({ skip: { file: 'test/case.js' }, root, target: { releases: { files: ['dist/built.js'] } }, releases: versions.map((release) => ({ ...release, dir: root })), runIn: async ({ sandbox, release }) => { assert.equal(sandbox, true); return { outcome: values[release.version] ?? 'unusable' }; } });
      assert.equal(result.shape, shape);
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});

test('history retains only tried transition bounds and caps concurrent release runs at four', async () => {
  const root = await fixture(); let active = 0; let maximum = 0;
  try {
    const result = await history({ skip: { file: 'test/case.js' }, root, target: { releases: { files: ['dist/built.js'] } }, releases: versions.map((release) => ({ ...release, dir: root })), runIn: async ({ release }) => {
      active += 1; maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      return { outcome: Number(release.version.split('.')[1]) < 4 ? 'fail' : 'pass' };
    } });
    assert.equal(result.shape, 'started-passing');
    assert.equal(result.since.version, '1.4.0');
    assert.equal(result.lastBad.version, '1.3.0');
    assert.ok(maximum <= 4);
    assert.equal(sentence(result), 'Failed in 1.3.0 (March 2013), then passed in every old release we tried from 1.4.0 (March 2014).');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('history enables the selected test in its work copy and reads an extracted release file', async () => {
  const root = await fixture();
  const source = "import test from 'node:test';\ntest.skip('case', () => {});\n";
  await writeFile(path.join(root, 'test', 'case.js'), source);
  const skip = findSkips(source, 'test/case.js')[0];
  const packageRoot = path.join(root, 'package');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'dist', 'built.js'), 'from tarball');
  const archivePath = path.join(root, 'release.tgz');
  assert.equal((await run(['tar', '-czf', archivePath, '-C', root, 'package'])).code, 0);
  const archive = await readFile(archivePath);
  const pkg = { time: Object.fromEntries(['1.0.0', '1.1.0', '1.2.0'].map((v) => [v, '2020-01-01'])), versions: Object.fromEntries(['1.0.0', '1.1.0', '1.2.0'].map((version) => [version, { dist: { tarball: version, integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}` } }])) };
  try {
    const releases = await prepareReleases({ target: { releases: { npm: 'example', files: ['dist/built.js'] } }, cacheDir: path.join(root, 'cache'), count: 3, fetch: async (url) => url.includes('registry') ? { ok: true, json: async () => pkg } : { ok: true, arrayBuffer: async () => archive } });
    const result = await history({ skip, root, target: { releases: { files: ['dist/built.js'] } }, releases, runIn: async ({ root: work }) => {
      assert.match(await readFile(path.join(work, 'test/case.js'), 'utf8'), /test\('case'/);
      assert.equal(await readFile(path.join(work, 'dist/built.js'), 'utf8'), 'from tarball');
      return { outcome: 'pass' };
    } });
    assert.equal(result.shape, 'always-passed');
    assert.equal(await readFile(path.join(root, 'test/case.js'), 'utf8'), source);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('history uses the real named runner in its work directory for passing and failing releases', async () => {
  const root = await mkdtemp(path.join(path.resolve(new URL('..', import.meta.url).pathname, 'work'), 'unskip-history-real-'));
  await mkdir(path.join(root, 'test'));
  await writeFile(path.join(root, 'package.json'), '{}');
  await mkdir(path.join(root, 'node_modules'));
  const workDir = path.join(root, 'history-work');
  const source = "import { test, expect } from 'bun:test';\nimport { value } from '../dist/built.js';\ntest('target', () => expect(value).toBe(1));\n";
  await writeFile(path.join(root, 'test', 'case.test.js'), source);
  const skip = { ...findTests(source, 'test/case.test.js')[0], id: undefined };
  const releases = [];
  for (const [version, value] of [['1.0.0', 1], ['1.1.0', 1], ['1.2.0', 2]]) {
    const dir = path.join(root, version);
    await mkdir(path.join(dir, 'dist'), { recursive: true });
    await writeFile(path.join(dir, 'dist', 'built.js'), `export const value = ${value};\n`);
    releases.push({ version, date: '2020-01-01', dir });
  }
  try {
    const result = await history({ skip, root, target: { command: [bun, 'test'], env: {}, timeoutMs: 10000, releases: { files: ['dist/built.js'] } }, releases, workDir });
    assert.deepEqual(result.outcomes.map(({ outcome }) => outcome), ['pass', 'pass', 'fail'], JSON.stringify(result.outcomes));
    assert.equal(result.shape, 'stopped-passing');
    assert.equal((await readFile(path.join(root, 'test/case.test.js'), 'utf8')), source);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('history preserves the reason for an unusable outcome', async () => {
  const root = await fixture();
  try {
    const reason = 'x'.repeat(350);
    const result = await history({ skip: { file: 'test/case.js' }, root, target: { releases: { files: [] } }, releases: [versions[0]], workDir: path.join(root, 'work'), runIn: async () => ({ outcome: 'unusable', why: reason }) });
    assert.equal(result.outcomes[0].why, reason.slice(0, 300));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('sentence hides failed release attempts unless none could run', () => {
  assert.equal(sentence({ shape: 'always-passed', since: { version: '0.3.9', date: '2017-03-01' }, outcomes: Array.from({ length: 9 }, (_, i) => ({ outcome: i ? 'pass' : 'unusable' })), couldNotRun: 1 }), 'Passed in every old release we tried, back to 0.3.9 (March 2017).');
  assert.equal(sentence({ shape: 'never-passed', outcomes: Array(8).fill({ outcome: 'fail' }), couldNotRun: 0 }), 'Failed in every old release we tried.');
  assert.equal(sentence({ shape: 'unknown', outcomes: [{ outcome: 'unusable' }], couldNotRun: 1 }), 'No old releases could be run.');
  assert.equal(sentence({ shape: 'unknown', outcomes: [{ outcome: 'pass' }], couldNotRun: 1 }), 'The old releases gave no clear answer.');
  assert.equal(sentence({ shape: 'started-passing', lastBad: { version: '0.3.9' }, since: { version: '0.6.4', date: '2020-09-01' } }), 'Failed in 0.3.9, then passed in every old release we tried from 0.6.4 (September 2020).');
  assert.equal(sentence({ shape: 'stopped-passing', lastGood: { version: '2.1.6' }, firstBad: { version: '4.0.6', date: '2023-06-01' } }), 'Passed up to 2.1.6, then failed in every old release we tried from 4.0.6 (June 2023).');
});

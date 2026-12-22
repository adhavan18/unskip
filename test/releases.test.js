import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/exec.js';
import { compareVersion, prepareReleases } from '../src/releases.js';

const target = { releases: { npm: 'example', files: ['dist/a.js', 'dist/b.js'] } };
const response = (body) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => body });

async function archive() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-tar-'));
  await mkdir(path.join(root, 'package', 'dist'), { recursive: true });
  await writeFile(path.join(root, 'package', 'dist', 'a.js'), 'export default 1;');
  await writeFile(path.join(root, 'package', 'dist', 'b.js'), 'export default 2;');
  const file = path.join(root, 'pkg.tgz');
  const result = await run(['tar', '-czf', file, '-C', root, 'package']);
  assert.equal(result.code, 0, result.stderr);
  return { root, data: await readFile(file) };
}

function metadata(data, versions = ['0.9.0', '0.10.0', '1.0.0']) {
  return { time: Object.fromEntries(versions.map((v, i) => [v, `201${i}-01-01T00:00:00Z`])), versions: Object.fromEntries(versions.map((version) => [version, { dist: { tarball: `https://fixture/${version}`, integrity: `sha512-${createHash('sha512').update(data).digest('base64')}` } }])) };
}

test('release preparation orders semver, drops unusable files, selects endpoints evenly and extracts actual tar entries', async () => {
  const { root, data } = await archive(); const cacheDir = path.join(root, 'cache'); let downloads = 0;
  const pkg = metadata(data, ['0.9.0', '0.10.0', '1.0.0-beta.1', '1.0.0']);
  const fetch = async (url) => url.includes('registry') ? response({ ...pkg, versions: Object.fromEntries(Object.entries(pkg.versions).filter(([v]) => v !== '1.0.0-beta.1')) }) : (downloads += 1, response(data));
  try {
    const releases = await prepareReleases({ target, cacheDir, count: 2, fetch });
    assert.deepEqual(releases.map((x) => x.version), ['0.9.0', '1.0.0']);
    assert.equal(compareVersion('0.10.0', '0.9.0') > 0, true);
    assert.equal(await readFile(path.join(releases[0].dir, 'dist/a.js'), 'utf8'), 'export default 1;');
    assert.equal(downloads, 2);
    await prepareReleases({ target, cacheDir, count: 2, fetch });
    assert.equal(downloads, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('release preparation downloads only sampled releases plus at most three newer neighbours', async () => {
  const { root, data } = await archive();
  const versions = Array.from({ length: 100 }, (_, index) => `1.${index}.0`);
  const pkg = metadata(data, versions);
  let downloads = 0;
  try {
    await prepareReleases({ target, cacheDir: path.join(root, 'cache'), count: 8, fetch: async (url) => url.includes('registry') ? response(pkg) : (downloads += 1, response(data)) });
    assert.ok(downloads <= 11, `downloaded ${downloads} releases`);
    assert.equal(downloads, 8);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('release selection excludes late patches and samples evenly by publish date', async () => {
  const { root, data } = await archive();
  const versions = ['1.0.0', '2.0.0', '3.0.0', '4.0.0', '2.0.10'];
  const pkg = metadata(data, versions);
  pkg.time = {
    '1.0.0': '2020-01-01T00:00:00Z',
    '2.0.0': '2020-02-01T00:00:00Z',
    '3.0.0': '2022-01-01T00:00:00Z',
    '4.0.0': '2023-01-01T00:00:00Z',
    '2.0.10': '2026-11-01T00:00:00Z',
  };
  try {
    const releases = await prepareReleases({ target, cacheDir: path.join(root, 'cache'), count: 3, fetch: async (url) => url.includes('registry') ? response(pkg) : response(data) });
    assert.deepEqual(releases.map(({ version }) => version), ['1.0.0', '3.0.0', '4.0.0']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('release preparation treats an incorrect integrity digest as unusable', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-integrity-'));
  try {
    const pkg = { time: { '1.0.0': '2020-01-01' }, versions: { '1.0.0': { dist: { tarball: 'pkg', integrity: 'sha512-wrong' } } } };
    assert.deepEqual(await prepareReleases({ target, cacheDir: root, count: 1, fetch: async (url) => url.includes('registry') ? response(pkg) : response(Buffer.from('bad')) }), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

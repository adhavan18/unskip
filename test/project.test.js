import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createProject } from '../src/project.js';
import { tinyProject, git } from './helpers/tiny-project.js';

test('project.refresh rebuilds only for product changes and serializes using with refresh', async () => {
  const fixture = await tinyProject();
  const workDir = path.join(fixture.root, 'workdir');
  const log = { write() {} };
  let builds = 0;
  let measures = 0;
  let active = 0;
  let overlap = false;
  const measure = async () => { measures += 1; return { passed: new Set(['suite']), failed: new Set() }; };
  const project = createProject({ repo: fixture.repo, workDir, target: fixture.target, log, measure: async (...args) => { builds += 1; return measure(...args); } });
  try {
    await project.refresh();
    assert.equal(builds, 1);
    assert.equal(measures, 1);
    await project.refresh();
    assert.equal(builds, 1);
    assert.equal(measures, 1);

    await fixture.set('test/one.js', "test.skip('case-1', () => { assert.equal(1, 1); });\n// test-only change\n");
    await fixture.commit('test change');
    await project.refresh();
    assert.equal(builds, 1);
    assert.equal(measures, 1);

    await fixture.set('src/product.js', 'export const value = 2;\n');
    await fixture.commit('product change');
    const use = project.using(async () => {
      active += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
    });
    const refresh = project.refresh().then(() => { if (active) overlap = true; });
    await Promise.all([use, refresh]);
    assert.equal(overlap, false);
    assert.equal(builds, 2);
    assert.equal(measures, 2);
  } finally { await fixture.cleanup(); }
});

test('a linked folder is not a change, even when the project only ignores it as a folder', async () => {
  const fixture = await tinyProject();
  const target = { ...fixture.target, link: ['node_modules'] };
  const measure = async () => ({ passed: new Set(), failed: new Set() });
  const refresh = () => createProject({ repo: fixture.repo, workDir: path.join(fixture.root, 'workdir'), target, log: { write() {} }, measure });
  try {
    await fixture.set('.gitignore', 'node_modules/\n');
    await fixture.commit('ignore the folder');
    await mkdir(path.join(fixture.repo, 'node_modules'), { recursive: true });
    const project = refresh();
    await project.refresh();
    assert.equal(await git(project.runDir, 'status', '--porcelain', '--', 'node_modules'), '');
    await refresh().refresh();
    const rules = await readFile(path.join(fixture.repo, '.git/info/exclude'), 'utf8');
    assert.equal(rules.split('\n').filter((rule) => rule === '/node_modules').length, 1);
  } finally { await fixture.cleanup(); }
});

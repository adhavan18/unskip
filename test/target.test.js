import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { readTarget, validateTarget } from '../src/target.js';

const target = { name: 'x', repo: 'work/repo', base: 'main', remote: 'origin', github: 'a/b', projectKey: 'a_b', testDir: 'test', build: ['bun', 'build.js'], builtFile: 'dist/x.js', command: ['bun', 'test'], suite: ['test/*.js'], path: '~/bin', env: {}, timeoutMs: 1000, protectedPaths: [] };

test('target validates required fields and expands home paths', () => {
  assert.equal(validateTarget(target).path, path.join(os.homedir(), 'bin'));
  assert.throws(() => validateTarget({ ...target, timeoutMs: -1 }), /timeoutMs/);
  assert.throws(() => validateTarget({ ...target, command: ['bun', 4] }), /command/);
  assert.throws(() => validateTarget({ ...target, extra: true }), /extra/);
  assert.throws(() => validateTarget(Object.fromEntries(Object.entries(target).filter(([key]) => key !== 'env'))), /env is required/);
});

test('readTarget reads the AlaSQL target definition', async () => {
  const loaded = await readTarget(new URL('../targets/alasql.json', import.meta.url));
  assert.equal(loaded.github, 'adhavan18/alasql');
  assert.equal(loaded.repo, 'work/alasql');
});

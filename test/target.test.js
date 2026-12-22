import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { readTarget, validateTarget } from '../src/target.js';

const target = { name: 'x', repo: 'work/repo', base: 'main', remote: 'origin', github: 'a/b', projectKey: 'a_b', testDir: 'test', build: ['bun', 'build.js'], builtFile: 'dist/x.js', command: ['bun', 'test'], suite: ['test/*.js'], path: '~/bin', env: {}, timeoutMs: 1000, protectedPaths: [] };

test('target validates required fields and expands home paths', () => {
  assert.equal(validateTarget(target).path, path.join(os.homedir(), 'bin'));
  assert.equal(validateTarget({ ...target, path: 'work/tool-bin' }, '/project').path, '/project/work/tool-bin');
  assert.equal(validateTarget({ ...target, repo: 'work/repo' }, '/project').repo, '/project/work/repo');
  assert.throws(() => validateTarget({ ...target, timeoutMs: -1 }), /timeoutMs/);
  assert.throws(() => validateTarget({ ...target, command: ['bun', 4] }), /command/);
  assert.throws(() => validateTarget({ ...target, extra: true }), /extra/);
  assert.throws(() => validateTarget(Object.fromEntries(Object.entries(target).filter(([key]) => key !== 'env'))), /env is required/);
});

test('readTarget rejects unchecked paths and accepts the legacy targets path', async () => {
  for (const input of ['../x', 'a/../../b', '', path.resolve('/absolute')]) await assert.rejects(readTarget(input), /Target must be a name/);
  assert.equal((await readTarget('targets/alasql.json')).github, 'adhavan18/alasql');
});

test('readTarget reads the AlaSQL target definition', async () => {
  const loaded = await readTarget(new URL('../targets/alasql.json', import.meta.url));
  assert.equal(loaded.github, 'adhavan18/alasql');
  assert.equal(loaded.repo, path.resolve(new URL('..', import.meta.url).pathname, 'work/alasql'));
  assert.deepEqual(loaded.link, ['node_modules']);
  assert.deepEqual(loaded.generated, ['src/alasqlparser.js']);
  assert.deepEqual(loaded.releases, { npm: 'alasql', files: ['dist/alasql.fs.js', 'dist/alasql.js'] });
  assert.equal(loaded.path, path.resolve(new URL('..', import.meta.url).pathname, 'work/alasql/.bun/node_modules/.bin'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { main, signInProblem } from '../src/cli.js';
import { safeNightPath } from '../src/folders.js';

const target = { name: 'sample', repo: 'work/sample', base: 'main', remote: 'origin', github: 'a/b', projectKey: 'a_b', testDir: 'test', build: ['node'], builtFile: 'dist.js', command: ['node'], suite: ['test/*.js'], path: 'bin', env: {}, timeoutMs: 1000, protectedPaths: [] };

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cli-'));
  await mkdir(path.join(root, 'targets'));
  await mkdir(path.join(root, 'runs', 'night-1'), { recursive: true });
  await writeFile(path.join(root, 'targets', 'sample.json'), JSON.stringify(target));
  await writeFile(path.join(root, 'runs', 'night-1', 'night.jsonl'), '');
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

async function capturedMain(args, root) {
  const errors = [];
  const original = console.error;
  console.error = (message) => errors.push(String(message));
  try { return { code: await main(args, root), errors }; }
  finally { console.error = original; }
}

test('night paths reject traversal and absolute names', () => {
  for (const name of ['../x', 'a/../../b', '', path.resolve('/absolute')]) assert.throws(() => safeNightPath('/tmp/runs', name));
  assert.equal(safeNightPath('/tmp/runs', 'night-1'), path.join('/tmp/runs', 'night-1'));
});

test('CLI refuses unsafe names and reports known targets for an unknown name', async () => {
  const env = await fixture();
  try {
    for (const name of ['../x', 'a/../../b', '', path.resolve('/absolute')]) {
      const { code } = await capturedMain(['report', '--target', name, '--night', 'night-1'], env.root);
      assert.equal(code, 2);
      const result = await capturedMain(['report', '--target', 'sample', '--night', name], env.root);
      assert.equal(result.code, 2);
    }
    const unknown = await capturedMain(['report', '--target', 'missing', '--night', 'night-1'], env.root);
    assert.equal(unknown.code, 2);
    assert.match(unknown.errors.join('\n'), /Known targets: sample/);
  } finally { await env.cleanup(); }
});

test('CLI makes a report for a valid target name', async () => {
  const env = await fixture();
  try {
    const result = await capturedMain(['report', '--target', 'sample', '--night', 'night-1'], env.root);
    assert.equal(result.code, 0);
    assert.match(await readFile(path.join(env.root, 'runs', 'night-1', 'report.html'), 'utf8'), /sample/);
    assert.match(await readFile(path.join(env.root, 'runs', 'night-1', 'report.md'), 'utf8'), /sample/);
  } finally { await env.cleanup(); }
});

test('a slow sign-in check is not reported as signed out', () => {
  assert.equal(signInProblem({ code: 0, timedOut: false }, 'p'), null);
  assert.match(signInProblem({ code: 1, timedOut: false }, 'p'), /not signed in.*login p/);
  assert.match(signInProblem({ code: null, timedOut: true }, 'p'), /did not say/);
});

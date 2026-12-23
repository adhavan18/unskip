import test from 'node:test';
import assert from 'node:assert/strict';
import { dropTirionCache } from '../src/leftovers.js';

const workspaces = JSON.stringify({ data: [
  { id: 'one', paths: ['/work/wt/one'] },
  { id: 'two', paths: ['/work/wt/two'] },
] });

function fakeRun(answers = {}) {
  const calls = [];
  const run = async (argv) => {
    calls.push(argv.slice(1));
    return { code: 0, stdout: workspaces, stderr: '', ...answers[argv[1]] };
  };
  return { calls, run };
}

test('only the cache of the finished folder is removed', async () => {
  const { calls, run } = fakeRun();
  assert.equal(await dropTirionCache({ dir: '/work/wt/two', run }), true);
  assert.deepEqual(calls[1], ['storage', 'clean', '--class', 'derived', '--workspace', 'two', '--yes']);
  assert.equal(calls.length, 2);
});

test('a folder Tirion never worked in needs no cleaning', async () => {
  const { calls, run } = fakeRun();
  assert.equal(await dropTirionCache({ dir: '/work/wt/three', run }), false);
  assert.equal(calls.length, 1);
});

test('a failed list or clean is reported', async () => {
  const dir = '/work/wt/one';
  await assert.rejects(dropTirionCache({ dir, run: fakeRun({ workspaces: { code: 1, stderr: 'no list' } }).run }), /no list/);
  await assert.rejects(dropTirionCache({ dir, run: fakeRun({ storage: { code: 1, stderr: 'in use' } }).run }), /in use/);
});

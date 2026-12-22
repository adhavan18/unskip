import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/exec.js';

test('run captures exit status and middle-truncates each output stream', async () => {
  const result = await run([process.execPath, '-e', "process.stdout.write('a'.repeat(100)); process.stderr.write('b'.repeat(100)); process.exitCode = 3"], { maxOutput: 12 });
  assert.equal(result.code, 3);
  assert.equal(result.timedOut, false);
  assert.match(result.stdout, /output truncated/);
  assert.match(result.stderr, /output truncated/);
});

test('run kills a process on timeout and rejects when it cannot start', async () => {
  const result = await run([process.execPath, '-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 30 });
  assert.equal(result.timedOut, true);
  await assert.rejects(run(['/definitely/not/a/program']));
});

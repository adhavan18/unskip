import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/exec.js';

test('preload counts imported node assert and strict assert calls', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'unskip-preload-import-'));
  const file = path.join(dir, 'test.mjs');
  const countFile = path.join(dir, 'count');
  try {
    await writeFile(file, "import { ok } from 'node:assert';\nimport { strictEqual } from 'node:assert/strict';\nok(true);\nstrictEqual(1, 1);\n");
    const preload = path.resolve('src/preload.cjs');
    await run([process.execPath, '--require', preload, file], { env: { ...process.env, UNSKIP_FILE: file, UNSKIP_FROM: '3', UNSKIP_TO: '4', UNSKIP_OUT: countFile } });
    assert.equal(await readFile(countFile, 'utf8'), '2');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('preload counts CommonJS assert, methods and strict assert calls only in the selected range', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'unskip-preload-'));
  const file = path.join(dir, 'test.cjs');
  const countFile = path.join(dir, 'count');
  try {
    await writeFile(file, "const assert = require('assert');\nassert(true);\nassert.equal(1, 1);\nassert.strict.ok(true);\n");
    const preload = path.resolve('src/preload.cjs');
    await run([process.execPath, '--require', preload, file], { env: { ...process.env, UNSKIP_FILE: file, UNSKIP_FROM: '2', UNSKIP_TO: '4', UNSKIP_OUT: countFile } });
    assert.equal(await readFile(countFile, 'utf8'), '3');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

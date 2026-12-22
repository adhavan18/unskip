import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openLog, readLog, toText } from '../src/log.js';

test('log appends, sanitizes, reads broken records and formats short text', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'unskip-log-'));
  const file = path.join(dir, 'night.log');
  const prior = process.env.TEST_SECRET;
  process.env.TEST_SECRET = 'sensitive-value';
  try {
    await writeFile(file, '{"type":"old"}\n{"type":');
    const log = openLog(file);
    const event = log.write({ type: 'ran', file: 'test311.js', title: 'SEARCH DISTINCT', verdict: 'passes', assertions: 4, runs: '5 of 5', output: 'sensitive-value' });
    log.close();
    assert.equal(event.output, '[hidden]');
    const result = readLog(file);
    assert.equal(result.broken, 1);
    assert.equal(result.events.length, 2);
    assert.equal(result.events[1].at.endsWith('Z'), true);
    assert.equal((await readFile(file, 'utf8')).includes('\n{"type":"ran"'), true);
    assert.match(toText({ at: event.at, type: 'runner', file: 'test311.js', title: 'SEARCH DISTINCT', verdict: 'passes', runs: '5 of 5', assertions: 4 }), /\d\d:\d\d  runner\s+test311\.js "SEARCH DISTINCT": passes 5 of 5, 4 checks/);
    assert.throws(() => log.write({ type: 'late' }), /closed/);
  } finally {
    if (prior === undefined) delete process.env.TEST_SECRET;
    else process.env.TEST_SECRET = prior;
    await rm(dir, { recursive: true, force: true });
  }
});

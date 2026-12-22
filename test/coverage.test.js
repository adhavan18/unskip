import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { linesOnlyThisTestRuns } from '../src/coverage.js';

test('coverage subtracts lines hit without the selected test', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cov-test-'));
  try {
    const fake = path.join(root, 'fake-bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs = require('node:fs'); const dir = process.argv.find(x => x.startsWith('--coverage-dir=')).slice(15); const junit = process.argv.find(x => x.startsWith('--reporter-outfile=')); const none = process.argv.includes('(?!)'); fs.mkdirSync(dir, {recursive:true}); fs.writeFileSync(dir + '/lcov.info', 'SF:dist/app.js\\nDA:1,1\\nDA:2,' + (none ? '0' : '1') + '\\nend_of_record\\n'); if(junit) fs.writeFileSync(junit.slice(19), '<testsuites><testsuite name="bun test"><testsuite name="test/a.js" file="test/a.js"><testsuite name="outer" file="test/a.js"><testcase name="title" file="test/a.js" line="1"/></testsuite></testsuite></testsuite></testsuites>');`);
    await chmod(fake, 0o755);
    const lines = await linesOnlyThisTestRuns({ root, file: 'test/a.js', parents: ['outer'], title: 'title', target: { command: [fake], env: {}, path: '', builtFile: 'dist/app.js', timeoutMs: 5000 }, sandbox: false });
    assert.deepEqual([...lines], [2]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

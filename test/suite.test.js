import test from 'node:test';
import assert from 'node:assert/strict';
import { regressions, runSuite } from '../src/suite.js';

test('runSuite rejects an empty suite instead of reporting success', async () => {
  await assert.rejects(runSuite({ root: process.cwd(), target: { suite: ['no-such-suite-*.js'], command: ['bun', 'test'], env: {}, path: '', timeoutMs: 1000 }, sandbox: false }), /no passed/);
});

test('regressions lists tests no longer passing and rejects empty sides', () => {
  assert.deepEqual(regressions({ passed: new Set(['a', 'b']) }, { passed: new Set(['b']) }), ['a']);
  assert.throws(() => regressions({ passed: new Set() }, { passed: new Set(['b']) }), /passed tests/);
  assert.throws(() => regressions({ passed: new Set(['a']) }, { passed: new Set() }), /passed tests/);
});

test('runSuite splits files and records testcase statuses with unique keys', async () => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-suite-test-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test/a.js'), '');
    await writeFile(path.join(root, 'test/b.js'), '');
    const fake = path.join(root, 'bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const out=process.argv.find(x=>x.startsWith('--reporter-outfile=')).slice(19);const file=process.argv.at(-1).slice(2);const items=file==='test/a.js'?'<testcase name="pass" file="test/a.js" line="1"/><testcase name="skip" file="test/a.js" line="2"><skipped/></testcase>':'<testcase name="fail" file="test/b.js" line="3"><failure>bad</failure></testcase>';fs.writeFileSync(out,'<testsuites><testsuite name="bun test"><testsuite name="'+file+'" file="'+file+'">'+items+'</testsuite></testsuite></testsuites>');`);
    await chmod(fake, 0o755);
    const result = await runSuite({ root, target: { suite: ['test/*.js'], command: [fake], env: {}, path: '', timeoutMs: 5000 }, shards: 2, sandbox: false });
    assert.deepEqual([...result.passed], ['test/a.js > pass #1']);
    assert.deepEqual([...result.missing], []);
    assert.deepEqual([...result.skipped], ['test/a.js > skip #1']);
    assert.deepEqual([...result.failed], ['test/b.js > fail #1']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

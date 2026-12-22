import test from 'node:test';
import assert from 'node:assert/strict';
import { regressions, runSuite } from '../src/suite.js';
import { oneAtATime } from '../src/lock.js';

test('oneAtATime queues async operations and continues after rejection', async () => {
  const queue = oneAtATime();
  const order = [];
  const first = queue(async () => { order.push('first-start'); await new Promise((resolve) => setTimeout(resolve, 10)); order.push('first-end'); throw new Error('expected'); });
  const second = queue(async () => { order.push('second'); return 2; });
  await assert.rejects(first, /expected/);
  assert.equal(await second, 2);
  assert.deepEqual(order, ['first-start', 'first-end', 'second']);
});

test('runSuite rejects an empty suite instead of reporting success', async () => {
  await assert.rejects(runSuite({ root: process.cwd(), target: { suite: ['no-such-suite-*.js'], command: ['bun', 'test'], env: {}, path: '', timeoutMs: 1000 }, sandbox: false }), /no passed/);
});

test('regressions lists tests and newly missing files and rejects empty sides', () => {
  assert.deepEqual(regressions({ passed: new Set(['a', 'b']), missing: new Set(['old.js']) }, { passed: new Set(['b']), missing: new Set(['new.js', 'old.js']) }), ['a', 'new.js > (whole file)']);
  assert.throws(() => regressions({ passed: new Set() }, { passed: new Set(['b']) }), /passed tests/);
  assert.throws(() => regressions({ passed: new Set(['a']) }, { passed: new Set() }), /passed tests/);
});

test('runSuite records files with no emitted testcases as missing', async () => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-suite-missing-'));
  try {
    await mkdir(path.join(root, 'test'));
    for (const file of ['a.js', 'b.js', 'c.js', 'd.js']) await writeFile(path.join(root, 'test', file), '');
    const fake = path.join(root, 'bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const out=process.argv.find(x=>x.startsWith('--reporter-outfile=')).slice(19);const files=process.argv.filter(x=>x.startsWith('./')).map(x=>x.slice(2));const test=files.filter(x=>x!=='test/b.js').map(file=>'<testcase name="pass" file="'+file+'"/>').join('');fs.writeFileSync(out,'<testsuites><testsuite name="bun test">'+(test?'<testsuite name="test" file="test">'+test+'</testsuite>':'')+'</testsuite></testsuites>');`);
    await chmod(fake, 0o755);
    const result = await runSuite({ root, target: { suite: ['test/*.js'], command: [fake], env: {}, path: '', timeoutMs: 5000 }, shards: 1, sandbox: false });
    assert.deepEqual([...result.missing], ['test/b.js']);
    assert.equal(result.passed.size, 3);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runSuite rejects when more than a quarter of files are missing', async () => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-suite-too-many-missing-'));
  try {
    await mkdir(path.join(root, 'test'));
    for (const file of ['a.js', 'b.js', 'c.js', 'd.js']) await writeFile(path.join(root, 'test', file), '');
    const fake = path.join(root, 'bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const out=process.argv.find(x=>x.startsWith('--reporter-outfile=')).slice(19);const files=process.argv.filter(x=>x.startsWith('./')).map(x=>x.slice(2));const test=files.filter(x=>x!=='test/a.js'&&x!=='test/b.js').map(file=>'<testcase name="pass" file="'+file+'"/>').join('');fs.writeFileSync(out,'<testsuites><testsuite name="bun test"><testsuite name="test" file="test">'+test+'</testsuite></testsuite></testsuites>');`);
    await chmod(fake, 0o755);
    await assert.rejects(runSuite({ root, target: { suite: ['test/*.js'], command: [fake], env: {}, path: '', timeoutMs: 5000 }, shards: 1, sandbox: false }), /more than a quarter/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runSuite collects complete lcov coverage per shard when requested', async () => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-suite-coverage-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test/a.js'), '');
    await writeFile(path.join(root, 'test/b.js'), '');
    const fake = path.join(root, 'bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const out=process.argv.find(x=>x.startsWith('--reporter-outfile=')).slice(19);const dir=process.argv.find(x=>x.startsWith('--coverage-dir=')).slice(15);const files=process.argv.filter(x=>x.startsWith('./')).map(x=>x.slice(2));fs.mkdirSync(dir,{recursive:true});const nl=String.fromCharCode(10);fs.writeFileSync(dir+'/lcov.info',['SF:dist/app.js','DA:4,1','DA:9,0','end_of_record'].join(nl));fs.writeFileSync(out,'<testsuites><testsuite name="bun test">'+files.map(file=>'<testcase name="pass" file="'+file+'"/>').join('')+'</testsuite></testsuites>');`);
    await chmod(fake, 0o755);
    const result = await runSuite({ root, target: { suite: ['test/*.js'], command: [fake], env: {}, path: '', builtFile: 'dist/app.js', timeoutMs: 5000 }, shards: 1, coverage: true, sandbox: false });
    assert.deepEqual([...result.lines], [4]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runSuite leaves coverage undefined when a shard has no lcov output', async () => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-suite-no-coverage-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test/a.js'), '');
    await writeFile(path.join(root, 'test/b.js'), '');
    const fake = path.join(root, 'bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const out=process.argv.find(x=>x.startsWith('--reporter-outfile=')).slice(19);const dir=process.argv.find(x=>x.startsWith('--coverage-dir=')).slice(15);const files=process.argv.filter(x=>x.startsWith('./')).map(x=>x.slice(2));if(files.includes('test/a.js')){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(dir+'/lcov.info','SF:dist/app.js\\nDA:4,1\\nend_of_record\\n');}fs.writeFileSync(out,'<testsuites><testsuite name="bun test">'+files.map(file=>'<testcase name="pass" file="'+file+'"/>').join('')+'</testsuite></testsuites>');`);
    await chmod(fake, 0o755);
    const result = await runSuite({ root, target: { suite: ['test/*.js'], command: [fake], env: {}, path: '', builtFile: 'dist/app.js', timeoutMs: 5000 }, shards: 2, coverage: true, sandbox: false });
    assert.equal(result.lines, undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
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

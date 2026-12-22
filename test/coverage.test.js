import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, chmod, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { linesOnlyThisTestRuns } from '../src/coverage.js';

test('coverage requires lines for the built file', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cov-empty-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test/a.js'), 'enabled');
    const fake = path.join(root, 'fake-bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs = require('node:fs'); const dir = process.argv.find(x => x.startsWith('--coverage-dir=')).slice(15); fs.mkdirSync(dir, {recursive:true}); fs.writeFileSync(dir + '/lcov.info', 'SF:dist/other.js\\nDA:1,1\\nend_of_record\\n');`);
    await chmod(fake, 0o755);
    await assert.rejects(linesOnlyThisTestRuns({ root, file: 'test/a.js', before: 'skipped', target: { command: [fake], env: {}, path: '', builtFile: 'dist/app.js', timeoutMs: 5000 }, sandbox: false }), /no lines for dist\/app\.js/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('generated-only coverage returns the original lines and marks them', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cov-generated-'));
  try {
    await mkdir(path.join(root, 'test'));
    await mkdir(path.join(root, 'dist'));
    await mkdir(path.join(root, 'generated'));
    await writeFile(path.join(root, 'test/a.js'), 'enabled');
    await writeFile(path.join(root, 'dist/app.js'), 'generated code;\n  other generated;\nx;\n');
    await writeFile(path.join(root, 'generated/parser.js'), '  generated code;  \nother generated;\n');
    const fake = path.join(root, 'fake-bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs = require('node:fs'); const dir = process.argv.find(x => x.startsWith('--coverage-dir=')).slice(15); const source = fs.readFileSync(process.argv.at(-1).slice(2), 'utf8'); fs.mkdirSync(dir, {recursive:true}); fs.writeFileSync(dir + '/lcov.info', 'SF:dist/app.js\\nDA:1,' + (source.includes('enabled') ? '1' : '0') + '\\nDA:2,' + (source.includes('enabled') ? '1' : '0') + '\\nDA:3,1\\nend_of_record\\n');`);
    await chmod(fake, 0o755);
    const result = await linesOnlyThisTestRuns({ root, file: 'test/a.js', before: 'disabled', target: { command: [fake], env: {}, path: '', builtFile: 'dist/app.js', generated: ['generated/parser.js'], timeoutMs: 5000 }, sandbox: false });
    assert.deepEqual([...result.lines], [1, 2]);
    assert.equal(result.onlyGenerated, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('suite coverage uses suite-exclusive lines and reports pre-filter reach', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cov-suite-'));
  try {
    await mkdir(path.join(root, 'test'));
    await mkdir(path.join(root, 'dist'));
    await mkdir(path.join(root, 'generated'));
    await writeFile(path.join(root, 'test/a.js'), 'enabled');
    await writeFile(path.join(root, 'dist/app.js'), 'shared;\nunique;\ngenerated;\n');
    await writeFile(path.join(root, 'generated/parser.js'), 'generated;\n');
    const fake = path.join(root, 'fake-bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs = require('node:fs'); const dir = process.argv.find(x => x.startsWith('--coverage-dir=')).slice(15); const source = fs.readFileSync(process.argv.at(-1).slice(2), 'utf8'); fs.mkdirSync(dir, {recursive:true}); fs.writeFileSync(dir + '/lcov.info', 'SF:dist/app.js\\nDA:1,1\\nDA:2,' + (source.includes('enabled') ? '1' : '0') + '\\nDA:3,' + (source.includes('enabled') ? '1' : '0') + '\\nend_of_record\\n');`);
    await chmod(fake, 0o755);
    const result = await linesOnlyThisTestRuns({ root, file: 'test/a.js', before: 'disabled', suiteLines: new Set([1, 3]), target: { command: [fake], env: {}, path: '', builtFile: 'dist/app.js', generated: ['generated/parser.js'], timeoutMs: 5000 }, sandbox: false });
    assert.deepEqual([...result.lines], [2]);
    assert.equal(result.scope, 'suite');
    assert.equal(result.reach, 1);
    assert.equal(result.onlyGenerated, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('suite coverage falls back to file scope when no suite-exclusive line exists', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cov-suite-fallback-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test/a.js'), 'enabled');
    const fake = path.join(root, 'fake-bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs = require('node:fs'); const dir = process.argv.find(x => x.startsWith('--coverage-dir=')).slice(15); const source = fs.readFileSync(process.argv.at(-1).slice(2), 'utf8'); fs.mkdirSync(dir, {recursive:true}); fs.writeFileSync(dir + '/lcov.info', 'SF:dist/app.js\\nDA:1,' + (source.includes('enabled') ? '1' : '0') + '\\nDA:2,1\\nend_of_record\\n');`);
    await chmod(fake, 0o755);
    const result = await linesOnlyThisTestRuns({ root, file: 'test/a.js', before: 'disabled', suiteLines: new Set([1, 2]), target: { command: [fake], env: {}, path: '', builtFile: 'dist/app.js', timeoutMs: 5000 }, sandbox: false });
    assert.deepEqual([...result.lines], [1]);
    assert.equal(result.scope, 'file');
    assert.equal(result.reach, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('coverage subtracts lines hit without the selected test', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-cov-test-'));
  try {
    await mkdir(path.join(root, 'test'));
    await writeFile(path.join(root, 'test/a.js'), 'enabled');
    const fake = path.join(root, 'fake-bun.js');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs = require('node:fs'); const dir = process.argv.find(x => x.startsWith('--coverage-dir=')).slice(15); const source = fs.readFileSync(process.argv.at(-1).slice(2), 'utf8'); fs.mkdirSync(dir, {recursive:true}); fs.writeFileSync(dir + '/lcov.info', 'SF:dist/app.js\\nDA:1,1\\nDA:2,' + (source.includes('enabled') ? '1' : '0') + '\\nend_of_record\\n');`);
    await chmod(fake, 0o755);
    const result = await linesOnlyThisTestRuns({ root, file: 'test/a.js', before: 'skipped', target: { command: [fake], env: {}, path: '', builtFile: 'dist/app.js', timeoutMs: 5000 }, sandbox: false });
    assert.deepEqual([...result.lines], [2]);
    assert.equal(result.onlyGenerated, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

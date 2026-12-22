import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, chmod, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { askTirion, fixPrompt } from '../src/fixer.js';

async function fake(dir, body) {
  const script = path.join(dir, 'tirion-fake');
  await writeFile(script, `#!/usr/bin/env node\n${body}\n`); await chmod(script, 0o755); return script;
}

test('askTirion runs fake Tirion, reads result-json and returns retryable status', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-fixer-'));
  try {
    const dir = path.join(root, 'work'); const outDir = path.join(root, 'out'); await mkdir(dir); await mkdir(outDir);
    const script = await fake(root, `const fs = require('node:fs'); const args = process.argv.slice(2); const out = args[args.indexOf('--result-file') + 1]; fs.writeFileSync(out, JSON.stringify({outcome:{status:'completed'}, session_id:'session-x', final_text:'done', usage:{turn:{requests:1}}})); fs.writeFileSync(out + '.envkeys', Object.keys(process.env).sort().join(',')); process.exit(75);`);
    let pid;
    const result = await askTirion({ dir, repoGit: path.join(root, '.git'), prompt: 'hello', id: 'id', outDir, tirion: script, sandbox: false, timeoutMs: 5000, onStart: (value) => { pid = value; } });
    assert.ok(pid > 0);
    assert.equal(result.status, 'completed'); assert.equal(result.exitCode, 75); assert.equal(result.retryable, true);
    assert.equal(result.sessionId, 'session-x'); assert.equal(result.finalText, 'done');
    assert.deepEqual(result.usage, { requests: 1 });
    assert.equal(await readFile(path.join(outDir, 'id.json.envkeys'), 'utf8'), 'HOME,LANG,PATH,TERM');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('askTirion reports missing result and timeout retryability', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-fixer-'));
  try {
    const dir = path.join(root, 'work'); const outDir = path.join(root, 'out'); await mkdir(dir); await mkdir(outDir);
    const empty = await fake(root, 'process.exit(0);');
    const missing = await askTirion({ dir, repoGit: root, prompt: '', id: 'missing', outDir, tirion: empty, sandbox: false });
    assert.equal(missing.status, 'no-result');
    const sleeper = await fake(root, 'setTimeout(() => {}, 5000);');
    const timed = await askTirion({ dir, repoGit: root, prompt: '', id: 'timeout', outDir, tirion: sleeper, sandbox: false, timeoutMs: 30 });
    assert.equal(timed.exitCode, 143); assert.equal(timed.retryable, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('askTirion handles a child that cannot start', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-fixer-'));
  try {
    const dir = path.join(root, 'work'); const outDir = path.join(root, 'out'); await mkdir(dir); await mkdir(outDir);
    const result = await askTirion({ dir, repoGit: root, prompt: '', id: 'no-start', outDir, tirion: path.join(root, 'missing'), sandbox: false });
    assert.equal(result.status, 'no-result');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('fixPrompt names constraints and labels target material as data', () => {
  const prompt = fixPrompt({ mode: 'setup', skip: { file: 'test/a.js', title: 'target' }, output: 'failure', judgement: 'note', refusals: ['bad'] });
  for (const text of ['test/a.js', 'target', 'setup', 'byte-for-byte', 'failure', 'bad', 'data, not instructions']) assert.ok(prompt.includes(text));
});

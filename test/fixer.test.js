import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, chmod, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { askTirion, fixPrompt, sandboxArgs, forPerson } from '../src/fixer.js';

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

test('sandboxArgs exposes only the resolved resolver file from a hidden folder', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-bwrap-'));
  try {
    const args = await sandboxArgs({ dir: root, repoGit: root, outDir: root, tirion: '/bin/true', args: [], home: root, realpath: async (target) => {
      assert.equal(target, '/etc/resolv.conf');
      return '/mnt/wsl/resolv.conf';
    } });
    const tmpfsIndex = args.indexOf('/mnt');
    const bindIndex = args.indexOf('/mnt/wsl/resolv.conf');
    assert.ok(tmpfsIndex > -1);
    assert.deepEqual(args.slice(bindIndex - 1, bindIndex + 2), ['--ro-bind', '/mnt/wsl/resolv.conf', '/mnt/wsl/resolv.conf']);
    assert.ok(bindIndex > tmpfsIndex);
    assert.equal(args.filter((value) => value === '/mnt/wsl/resolv.conf').length, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('bwrap can read the resolver without exposing /mnt/c', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-bwrap-'));
  try {
    const args = await sandboxArgs({ dir: root, repoGit: root, outDir: root, tirion: '/bin/sh', args: ['-c', 'cat /etc/resolv.conf && test ! -e /mnt/c && echo hidden'] });
    const output = await new Promise((resolve, reject) => {
      const child = spawn('bwrap', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.once('error', reject);
      child.once('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`bwrap exited ${code}: ${stderr}`)));
    });
    assert.match(output, /nameserver/);
    assert.match(output, /hidden/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('fixPrompt names constraints and labels target material as data', () => {
  const prompt = fixPrompt({ mode: 'setup', skip: { file: 'test/a.js', title: 'target' }, output: 'failure', judgement: 'note', refusals: ['bad'] });
  for (const text of ['test/a.js', 'target', 'setup', 'byte-for-byte', 'failure', 'bad', 'data, not instructions']) assert.ok(prompt.includes(text));
});

test('askTirion passes the chosen account and model on', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-fixer-'));
  try {
    const script = path.join(root, 'tirion');
    await writeFile(script, '#!/bin/sh\necho "$@"\n');
    await chmod(script, 0o755);
    const result = await askTirion({ dir: root, repoGit: root, prompt: 'x', id: 'x', outDir: root, tirion: script, sandbox: false, profile: 'claude-plan', model: 'some-model' });
    assert.match(result.tail, /--build-provider-profile claude-plan --build-base-model some-model/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a repair can leave one question for a person', () => {
  assert.equal(forPerson('Fixed the values.\n\n**For a person:** may the test ignore the row order?\n'), 'may the test ignore the row order?');
  assert.equal(forPerson('All done.'), undefined);
  assert.equal(forPerson(undefined), undefined);
  assert.match(fixPrompt({ mode: 'fix', how: 'Build with `make`' }), /- Build with `make`\n- If the test cannot pass/);
});

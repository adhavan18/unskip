import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tirionModel } from '../src/tirion-model.js';
import { tinyProject } from './helpers/tiny-project.js';

test('tirion model retries once when the provider answer is not JSON', async () => {
  const fixture = await tinyProject();
  const readDir = fixture.repo;
  const answers = ['not JSON', '{"verdict":"unproven"}'];
  const prompts = [];
  const model = tirionModel({ readDir, ask: async (request) => {
    prompts.push(request);
    return { status: 'completed', finalText: answers.shift(), usage: { input_tokens: 3, output_tokens: 2 } };
  } });
  try {
    const result = await model.generate({ messages: [{ role: 'user', content: 'Judge this' }] });
    assert.equal(prompts.length, 2);
    assert.equal(prompts[1].prompt.includes('Answer with the JSON object alone.'), true);
    assert.equal(result.content, '{"verdict":"unproven"}');
    assert.deepEqual(result.usage, { inputTokens: 3, outputTokens: 2 });
  } finally { await fixture.cleanup(); }
});

test('tirion model accepts fenced JSON without retrying', async () => {
  const fixture = await tinyProject();
  let calls = 0;
  try {
    const model = tirionModel({ readDir: fixture.repo, ask: async () => {
      calls += 1;
      return { status: 'completed', finalText: `\`\`\`json\n{"verdict":"unproven"}\n\`\`\`` };
    } });
    const result = await model.generate({ messages: [{ role: 'user', content: 'Judge this' }] });
    assert.equal(calls, 1);
    assert.equal(result.content, `\`\`\`json\n{"verdict":"unproven"}\n\`\`\``);
  } finally { await fixture.cleanup(); }
});

test('tirion model refuses and restores a read-only checkout changed by an agent', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': "test.skip('case-1', () => { assert.equal(1, 1); });\n" } });
  const readDir = path.join(fixture.root, 'read-dir');
  await mkdir(readDir, { recursive: true });
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['-C', fixture.repo, 'worktree', 'add', '--quiet', '--detach', readDir, 'main']);
  try {
    const model = tirionModel({ readDir, ask: async () => {
      await writeFile(path.join(readDir, 'intruder.db'), 'untrusted');
      return { status: 'completed', finalText: '{"ok":true}' };
    } });
    await assert.rejects(model.generate({ messages: [{ role: 'user', content: 'Read only' }] }), /changed the project/);
    assert.equal(await readFile(path.join(readDir, 'test/one.js'), 'utf8'), "test.skip('case-1', () => { assert.equal(1, 1); });\n");
    await assert.rejects(readFile(path.join(readDir, 'intruder.db')));
  } finally {
    execFileSync('git', ['-C', fixture.repo, 'worktree', 'remove', '--force', readDir]);
    await rm(readDir, { recursive: true, force: true });
    await fixture.cleanup();
  }
});

test('a wait for the provider does not keep the project locked', async () => {
  const fixture = await tinyProject();
  let locked = false;
  const seen = [];
  const answers = [{ status: 'failed' }, { status: 'completed', finalText: '{}' }];
  try {
    const model = tirionModel({
      readDir: fixture.repo,
      ask: async () => answers.shift(),
      using: async (fn) => { locked = true; try { return await fn(); } finally { locked = false; } },
      patiently: async (step) => { await step(); seen.push(locked); return step(); },
    });
    await model.generate({ messages: [{ role: 'user', content: 'Judge this' }] });
    assert.deepEqual(seen, [false]);
  } finally { await fixture.cleanup(); }
});

test('a judge that asks for a command is asked again', async () => {
  const fixture = await tinyProject();
  const answers = [{ status: 'failed', asked: true }, { status: 'failed', asked: true }, { status: 'completed', finalText: '{"verdict":"fix"}' }];
  try {
    const model = tirionModel({ readDir: fixture.repo, ask: async () => answers.shift() });
    assert.equal((await model.generate({ messages: [{ role: 'user', content: 'Judge this' }] })).content, '{"verdict":"fix"}');
    const never = tirionModel({ readDir: fixture.repo, ask: async () => ({ status: 'failed', asked: true }) });
    await assert.rejects(never.generate({ messages: [{ role: 'user', content: 'Judge this' }] }), /did not finish/);
  } finally { await fixture.cleanup(); }
});

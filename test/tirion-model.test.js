import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tirionModel } from '../src/tirion-model.js';
import { createOmega, agentStep, defineWorkflow, inputStep, workflowEdge } from '@future-agi/omega-core';

test('Tirion provider runs through Omega agentStep with text content and ModelUsage', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tirion-model-'));
  try {
    const dir = path.join(root, 'work');
    const out = path.join(root, 'capture.json');
    await mkdir(dir);
    const fake = path.join(root, 'tirion');
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const a=process.argv.slice(2);const p=a[a.indexOf('--prompt')+1];fs.writeFileSync(${JSON.stringify(out)},JSON.stringify({args:a,prompt:p}));fs.writeFileSync(a[a.indexOf('--result-file')+1],JSON.stringify({outcome:{status:p.includes('fail')?'blocked':'completed'},final_text:'final',usage:{turn:{input_tokens:8,output_tokens:2}}}));`);
    await chmod(fake, 0o755);
    const model = tirionModel({ dir, repoGit: root, tirion: fake, sandbox: false });
    assert.deepEqual(model.supports, ['text']);
    const workflow = defineWorkflow({
      id: 'test-tirion-provider', name: 'Tirion provider test', entryNodeIds: ['input'], outputNodeId: 'ask',
      steps: [inputStep('input'), agentStep('ask', { id: 'worker', name: 'Worker', model: model.id, instructions: 'Answer the user.', tools: [] }, { inline: true, inputFrom: 'input' })],
      edges: [workflowEdge('input', 'ask')],
    });
    const app = createOmega({ providers: [model], agents: [] });
    const runResult = await app.runWorkflow(workflow, { input: 'Ask' });
    assert.equal(runResult.status, 'succeeded', JSON.stringify(runResult));
    const call = JSON.parse(await readFile(out, 'utf8'));
    assert.match(call.prompt, /user:\n\{"input":"Ask"\}/);
    assert.match(JSON.stringify(runResult.output), /final/);
    const generated = await model.generate({ messages: [{ role: 'user', content: 'usage check' }], signal: new AbortController().signal });
    assert.equal(generated.content, 'final');
    assert.deepEqual(generated.usage, { inputTokens: 8, outputTokens: 2 });
    await assert.rejects(model.generate({ messages: [{ role: 'user', content: 'fail' }] }), /Tirion did not complete: blocked/);
    assert.equal(call.args[call.args.indexOf('--access') + 1], 'manual');
    assert.equal(call.args[call.args.indexOf('--prompt-permission-mode') + 1], 'fail-on-ask');
    assert.equal(call.args[call.args.indexOf('--max-model-requests') + 1], '3');
    assert.deepEqual(await (await import('node:fs/promises')).readdir(path.join(dir, 'ask')), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

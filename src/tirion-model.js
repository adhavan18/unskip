import path from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { askTirion } from './fixer.js';
import { withPauses } from './pause.js';

function promptText(messages) {
  return messages.map((message) => `${message.role ?? 'user'}:\n${typeof message.content === 'string' ? message.content : JSON.stringify(message.content)}`).join('\n\n');
}

function usageOf(usage) {
  const source = usage ?? {};
  return {
    inputTokens: source.inputTokens ?? source.input_tokens ?? source.prompt_tokens ?? 0,
    outputTokens: source.outputTokens ?? source.output_tokens ?? source.completion_tokens ?? 0,
  };
}

export function tirionModel({ dir, repoGit, tirion = 'tirion', sandbox = true, timeoutMs = 1200000 } = {}) {
  if (!dir || !repoGit) throw new TypeError('dir and repoGit are required');
  return {
    id: 'tirion-chatgpt',
    supports: ['text'],
    async generate(request) {
      const { messages = [], signal } = request;
      const askRoot = path.join(dir, 'ask');
      await mkdir(askRoot, { recursive: true });
      const base = await mkdtemp(path.join(askRoot, 'call-'));
      const outDir = path.join(base, 'out');
      await mkdir(outDir, { recursive: true });
      try {
        const result = await withPauses(() => askTirion({ dir: base, repoGit, prompt: promptText(messages), id: 'answer', outDir, tirion, sandbox, timeoutMs, maxRequests: 3, access: 'manual', permissionMode: 'fail-on-ask', signal }), { now: Date.now });
        if (result.status !== 'completed') throw new Error(`Tirion did not complete: ${result.status}`);
        return { content: result.finalText, usage: usageOf(result.usage) };
      } finally { await rm(base, { recursive: true, force: true }); }
    },
  };
}

export default tirionModel;

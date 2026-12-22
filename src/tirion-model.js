import { gitOk, git } from './git.js';
import { stripCodeFence } from './agents.js';

const textOf = (content) => (typeof content === 'string'
  ? content : content.map((part) => part.text ?? '').join('\n'));

function isJson(text) {
  try { JSON.parse(stripCodeFence(text)); return true; } catch { return false; }
}

// Lets Omega's agents think with Tirion and the account it is signed in to, so there is no API key.
// The agent works in a checkout of the project where it can read but not write. `patiently` waits for the
// network or a used-up allowance. It goes around `using`, so that a wait does not keep the project locked.
export function tirionModel({ ask, readDir, using = (fn) => fn(), patiently = (step) => step() }) {
  let calls = 0;
  async function once(prompt, signal) {
    calls += 1;
    const id = `answer-${process.pid}-${calls}`;
    const result = await patiently(() => using(async () => {
      const answer = await ask({ dir: readDir, id, prompt, signal, access: 'manual', permissionMode: 'fail-on-ask', maxRequests: 12 });
      if (await git(readDir, 'status', '--porcelain')) {
        await gitOk(readDir, 'reset', '--quiet', '--hard');
        await gitOk(readDir, 'clean', '-fd');
        throw new Error('An agent that may only read changed the project. Its answer is not used.');
      }
      return answer;
    }));
    if (result.status !== 'completed') throw new Error(`Tirion did not finish: ${result.status} ${String(result.tail).slice(-300)}`);
    return result;
  }
  return {
    id: 'tirion',
    supports: ['text'],
    async generate({ messages, signal }) {
      const prompt = messages.map((message) => textOf(message.content)).join('\n\n');
      let result = await once(prompt, signal);
      if (!isJson(result.finalText)) result = await once(`${prompt}\n\nAnswer with the JSON object alone.`, signal);
      return {
        content: result.finalText,
        usage: { inputTokens: result.usage?.input_tokens ?? 0, outputTokens: result.usage?.output_tokens ?? 0 },
      };
    },
  };
}

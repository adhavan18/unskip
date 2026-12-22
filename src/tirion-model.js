import { gitOk, git } from './git.js';
import { stripCodeFence } from './agents.js';

const textOf = (content) => (typeof content === 'string'
  ? content : content.map((part) => part.text ?? '').join('\n'));

const READ_ONLY = 'You can read and search the files here. Commands cannot be run: asking for one ends your work without an answer.';
const TRIES = 4;

function isJson(text) {
  try { JSON.parse(stripCodeFence(text)); return true; } catch { return false; }
}

// Lets Omega's agents think with Tirion and the account it is signed in to, so there is no API key.
// The agent works in a checkout of the project where it can read but not write. `patiently` waits for the
// network or a used-up allowance. It goes around `using`, so that a wait does not keep the project locked.
export function tirionModel({ ask, readDir, using = (fn) => fn(), patiently = (step) => step() }) {
  let calls = 0;
  // Asking for a command ends the call. That is no answer about the test, so the question is put again.
  async function once(prompt, signal) {
    let result;
    for (let turn = 0; turn < TRIES; turn += 1) {
      result = await call(`${READ_ONLY}\n\n${prompt}`, signal);
      if (!result.asked) break;
    }
    if (result.status !== 'completed') throw new Error(`Tirion did not finish: ${result.status} ${String(result.tail).slice(-300)}`);
    return result;
  }

  async function call(prompt, signal) {
    calls += 1;
    const id = `answer-${process.pid}-${calls}`;
    return patiently(() => using(async () => {
      const answer = await ask({ dir: readDir, id, prompt, signal, access: 'manual', permissionMode: 'fail-on-ask', maxRequests: 12 });
      if (await git(readDir, 'status', '--porcelain')) {
        await gitOk(readDir, 'reset', '--quiet', '--hard');
        await gitOk(readDir, 'clean', '-fd');
        throw new Error('An agent that may only read changed the project. Its answer is not used.');
      }
      return answer;
    }));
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

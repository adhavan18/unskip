import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { runNight } from '../../src/night.js';
import { git } from './tiny-project.js';

const root = process.env.TINY_ROOT;
const target = JSON.parse(process.env.TINY_TARGET);
const hangAt = process.env.HANG_AT;
const control = async (place) => {
  if (hangAt === place) {
    await writeFile(process.env.HANG_MARKER, place);
    await new Promise(() => {});
  }
};
const parts = {
  processes: { stopAll: () => 0 },
  runSkip: async ({ skip }) => {
    const fails = skip.title.includes('fail');
    return { verdict: skip.title.includes('hollow') ? 'hollow' : fails ? 'fails' : 'passes', runs: [{ message: fails ? 'expected failure' : '', assertions: 1 }] };
  },
  runSuite: async () => ({ passed: new Set(), failed: new Set() }),
  history: async () => ({ shape: 'none', since: null }),
  prepareReleases: async () => [],
  fix: async () => { await control('fix'); return { status: 'completed' }; },
  referee: async ({ dir }) => { await control('referee'); return { ok: true, reasons: [] }; },
  gateAndMerge: async ({ change }) => {
    await git(change.dir, 'push', '--quiet', change.remote, 'HEAD:main');
    await control('gateAndMerge');
    return { merged: true, number: 1, url: 'local', sha: await git(change.dir, 'rev-parse', 'HEAD') };
  },
};
const model = () => ({
  id: 'fake-model', supports: ['text'],
  async generate({ messages }) {
    const text = messages.map((message) => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n');
    const review = text.includes('block boolean') || text.includes('"block"');
    return { content: review ? '{"block":false,"reasons":[]}' : '{"verdict":"fix","why":"product issue","quotes":[{"file":"test/one.js","text":"test.skip"}],"question":""}' };
  },
});

await runNight({ root, name: 'tiny', target, parts, model });

import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { run } from './exec.js';

async function before(dir, base, file) {
  const result = await run(['git', 'show', `${base}:${file}`], { cwd: dir, maxOutput: 64 * 1024 * 1024 });
  return result.code === 0 ? result.stdout : null;
}

// For a repair no bug has to be planted, there was a real one. Takes the repair out, builds, asks the test
// and puts everything back. All other tests were green with that bug in place, that is what the baseline says.
export async function withoutRepair({ dir, base, files, builtFile, build, test }) {
  const kept = new Map([[builtFile, await readFile(path.join(dir, builtFile))]]);
  for (const { path: file } of files) kept.set(file, await readFile(path.join(dir, file)).catch(() => null));
  const put = (file, content) => (content === null
    ? rm(path.join(dir, file), { force: true }) : writeFile(path.join(dir, file), content));
  try {
    for (const { path: file } of files) await put(file, await before(dir, base, file));
    if (!await build()) return 'not-built';
    return await test();
  } finally {
    for (const [file, content] of kept) await put(file, content);
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { askTirion } from '../src/fixer.js';

test('askTirion combines stdout and stderr into an 8000-character tail', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-tail-'));
  try {
    const dir = path.join(root, 'work');
    const outDir = path.join(root, 'out');
    await mkdir(dir);
    const script = path.join(root, 'fake');
    await writeFile(script, `#!/usr/bin/env node\nconst fs=require('node:fs');process.stdout.write('o'.repeat(9000));process.stderr.write('e'.repeat(9000));const a=process.argv.slice(2);fs.writeFileSync(a[a.indexOf('--result-file')+1],JSON.stringify({final_text:'ok'}));`);
    await chmod(script, 0o755);
    const result = await askTirion({ dir, repoGit: root, prompt: 'test', id: 'tail', outDir, tirion: script, sandbox: false, timeoutMs: 5000 });
    assert.equal(result.tail.length, 8000);
    assert.ok(/^[oe]+$/.test(result.tail));
  } finally { await rm(root, { recursive: true, force: true }); }
});

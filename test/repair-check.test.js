import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withoutRepair } from '../src/repair-check.js';
import { git, tinyProject } from './helpers/tiny-project.js';

test('takes a repair out for one run and puts every file back', async () => {
  const fixture = await tinyProject({ files: { 'src/a.js': 'broken\n', 'dist/index.js': 'built\n' } });
  try {
    const at = (file) => path.join(fixture.repo, file);
    const base = await git(fixture.repo, 'rev-parse', 'HEAD');
    await writeFile(at('src/a.js'), 'repaired\n');
    await writeFile(at('src/new.js'), 'helper\n');
    let seen;
    const verdict = await withoutRepair({
      dir: fixture.repo, base, files: [{ path: 'src/a.js' }, { path: 'src/new.js' }], builtFile: 'dist/index.js',
      build: async () => { await writeFile(at('dist/index.js'), 'other\n'); return true; },
      test: async () => {
        seen = [await readFile(at('src/a.js'), 'utf8'), await readFile(at('src/new.js'), 'utf8').catch(() => 'gone')];
        return 'fails';
      },
    });
    assert.equal(verdict, 'fails');
    assert.deepEqual(seen, ['broken\n', 'gone']);
    assert.equal(await readFile(at('src/a.js'), 'utf8'), 'repaired\n');
    assert.equal(await readFile(at('src/new.js'), 'utf8'), 'helper\n');
    assert.equal(await readFile(at('dist/index.js'), 'utf8'), 'built\n');
  } finally { await fixture.cleanup(); }
});

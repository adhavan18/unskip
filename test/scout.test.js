import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { enableOne, findSkips, findTests, scanRepo } from '../src/scout.js';

test('findSkips recognizes calls, source titles, nesting and locations', () => {
  const source = `// it.skip('comment')\nconst text = "xit('string')";\nit.skip('plain');\nit.skip(\x60template\x60);\ntest.skip(title + suffix);\nxspecify('legacy');\ndescribe.skip('outer', () => {\n  context('inner', () => {\n    xit('nested');\n  });\n});`;
  const skips = findSkips(source, 'a.js');
  assert.deepEqual(skips.map(({ kind, title, parents, insideSkipped }) => ({ kind, title, parents, insideSkipped })), [
    { kind: 'test', title: 'plain', parents: [], insideSkipped: false },
    { kind: 'test', title: 'template', parents: [], insideSkipped: false },
    { kind: 'test', title: 'title + suffix', parents: [], insideSkipped: false },
    { kind: 'test', title: 'legacy', parents: [], insideSkipped: false },
    { kind: 'suite', title: 'outer', parents: [], insideSkipped: false },
    { kind: 'test', title: 'nested', parents: ['outer', 'inner'], insideSkipped: true },
  ]);
  assert.equal(skips[0].line, 3);
  assert.equal(skips[0].endLine, 3);
  const multiline = findSkips("it.skip(\n  'multi'\n);", 'multi.js')[0];
  assert.equal(multiline.endLine, 3);
  assert.equal(skips[0].column, 1);
});

test('findTests lists live and skipped tests in source order with skip state', () => {
  const tests = findTests("describe('group', () => { it('same', () => {}); it.skip('same', () => {}); });", 'f.js');
  assert.deepEqual(tests.map(({ title, parents, skipped }) => ({ title, parents, skipped })), [
    { title: 'same', parents: ['group'], skipped: false },
    { title: 'same', parents: ['group'], skipped: true },
  ]);
});

test('duplicate ids are numbered, stable across unrelated line movement', () => {
  const first = findSkips("it.skip('same');\nit.skip('same');", 'f.js');
  const moved = findSkips("\n\nconst x = 1;\nit.skip('same');\nit.skip('same');", 'f.js');
  assert.deepEqual(first.map((skip) => skip.id), moved.map((skip) => skip.id));
  assert.match(first[1].id, /-2$/);
});

test('enableOne only enables selected skip and skipped ancestors', () => {
  const source = `describe.skip('outer', () => {\n  it.skip('first');\n  suite.skip('inner', () => {\n    xit('target');\n  });\n  it.skip('other');\n});`;
  const skips = findSkips(source, 'f.js');
  const enabled = enableOne(source, 'f.js', skips.find((skip) => skip.title === 'target').id);
  assert.equal(enabled, `describe('outer', () => {\n  it.skip('first');\n  suite('inner', () => {\n    it('target');\n  });\n  it.skip('other');\n});`);
  assert.throws(() => enableOne(source, 'f.js', 'missing'), /Unknown skip id/);
});

test('parse failures name the file', () => {
  assert.throws(() => findSkips('function (', 'broken.js'), /broken\.js/);
});

test('scanRepo is sorted, filters extensions and node_modules, reports unreadable parses', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'scout-'));
  try {
    await mkdir(path.join(root, 'src', 'node_modules'), { recursive: true });
    await writeFile(path.join(root, 'src', 'b.cjs'), "xit('b')");
    await writeFile(path.join(root, 'src', 'a.mjs'), "it.skip('a')");
    await writeFile(path.join(root, 'src', 'bad.js'), 'const =');
    await writeFile(path.join(root, 'src', 'ignored.ts'), "it.skip('no')");
    await writeFile(path.join(root, 'src', 'node_modules', 'dep.js'), "it.skip('no')");
    const result = await scanRepo(root, 'src');
    assert.deepEqual(result.skips.map((skip) => skip.file), ['src/a.mjs', 'src/b.cjs']);
    assert.deepEqual(result.unreadable.map((item) => item.file), ['src/bad.js']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDiff } from '../src/rules.js';
import { findSkips } from '../src/scout.js';

const oldTest = "it.skip('target', () => { assert.equal(1, 1); });\n";
const newTest = "it('target', () => { assert.equal(1, 1); });\n";
const skip = { ...findSkips(oldTest, 'test/a.test.js')[0], file: 'test/a.test.js' };
function check(before = new Map([['test/a.test.js', oldTest]]), after = new Map([['test/a.test.js', newTest]]), mode = 'revive', files = null) {
  files ??= [...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file)).map((path) => ({ path, status: 'M' }));
  const source = before.get(skip.file);
  const selected = source === undefined ? skip : findSkips(source, skip.file).find((item) => item.title === skip.title) ?? skip;
  return checkDiff({ before, after, files, skip: selected, mode });
}
function reason(result, text) { assert.ok(result.reasons.some((item) => item.toLowerCase().includes(text.toLowerCase())), result.reasons.join('\n')); }

test('accepts a minimal revive', () => assert.equal(check().ok, true));
test('accepts product fix while freezing test', () => assert.equal(check(new Map([['test/a.test.js', oldTest], ['src/a.js', 'old\n']]), new Map([['test/a.test.js', newTest], ['src/a.js', 'new\n']]), 'fix').ok, true));
test('accepts setup in the named test file with frozen body', () => assert.equal(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', "const setup = true;\nit('target', () => { assert.equal(1, 1); });\n"]]), 'setup').ok, true));
test('the second skip of a file is the named test', () => {
  const beforeText = "it.skip('same', () => {}); it.skip('target', () => {});\n";
  const named = findSkips(beforeText, 'test/a.test.js')[1];
  const afterText = "it.skip('same', () => {}); it('target', () => {});\n";
  assert.equal(checkDiff({ before: new Map([['test/a.test.js', beforeText]]), after: new Map([['test/a.test.js', afterText]]), files: [{ path: 'test/a.test.js', status: 'M' }], skip: named, mode: 'revive' }).ok, true);
});
test('two tests with the same title are matched by identity and exact expected file', () => {
  const beforeText = "it.skip('same', () => { assert.equal(1, 1); }); it.skip('same', () => { assert.equal(2, 2); });\n";
  const named = findSkips(beforeText, 'test/a.test.js')[1];
  const afterText = beforeText.replace("it.skip('same', () => { assert.equal(2, 2); });", "it('same', () => { assert.equal(2, 2); });");
  assert.equal(checkDiff({ before: new Map([['test/a.test.js', beforeText]]), after: new Map([['test/a.test.js', afterText]]), files: [{ path: 'test/a.test.js', status: 'M' }], skip: named, mode: 'revive' }).ok, true);
});
test('enabling a skip inside a skipped suite also enables its enclosing suite', () => {
  const beforeText = "xdescribe('outer', () => { it.skip('target', () => {}); });\n";
  const named = findSkips(beforeText, 'test/a.test.js')[1];
  const afterText = "describe('outer', () => { it('target', () => {}); });\n";
  assert.equal(checkDiff({ before: new Map([['test/a.test.js', beforeText]]), after: new Map([['test/a.test.js', afterText]]), files: [{ path: 'test/a.test.js', status: 'M' }], skip: named, mode: 'revive' }).ok, true);
});
test('setup rejects a quiet edit to another live test', () => {
  const beforeText = "it.skip('target', () => {}); it('live', () => { assert.equal(1, 1); });\n";
  const named = findSkips(beforeText, 'test/a.test.js')[0];
  const afterText = "it('target', () => {}); it('live', () => { assert.equal(1, 2); });\n";
  reason(checkDiff({ before: new Map([['test/a.test.js', beforeText]]), after: new Map([['test/a.test.js', afterText]]), files: [{ path: 'test/a.test.js', status: 'M' }], skip: named, mode: 'setup' }), 'live test changed');
});
test('setup rejects deletion of an assertion', () => {
  const beforeText = "it.skip('target', () => { assert.equal(1, 1); });\n";
  const named = findSkips(beforeText, 'test/a.test.js')[0];
  const afterText = "it('target', () => {});\n";
  reason(checkDiff({ before: new Map([['test/a.test.js', beforeText]]), after: new Map([['test/a.test.js', afterText]]), files: [{ path: 'test/a.test.js', status: 'M' }], skip: named, mode: 'setup' }), 'delete');
});
test('refuses a second NOSONAR in a file that already has one', () => {
  const before = new Map([['test/a.test.js', oldTest], ['src/a.js', 'x(); // NOSONAR\n']]);
  const after = new Map([['test/a.test.js', newTest], ['src/a.js', 'x(); // NOSONAR\ny(); // NOSONAR\n']]);
  reason(check(before, after, 'fix'), 'NOSONAR');
});
test('refuses a changed-file list that disagrees with snapshots', () => {
  reason(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', newTest]]), 'revive', [{ path: 'other.js', status: 'M' }]), 'disagrees');
});

test('refuses no change', () => reason(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', oldTest]])), 'No change'));
test('refuses named skip left skipped', () => reason(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', oldTest.replace('target', 'target')]])), 'Only enabling'));
test('refuses another skip enabled, removed, or added', () => {
  const before = new Map([['test/a.test.js', "it.skip('target', () => {}); it.skip('other', () => {});\n"]]);
  const after = new Map([['test/a.test.js', "it('target', () => {}); it('other', () => {});\n"]]);
  reason(check(before, after), 'Only enabling');
});
test('refuses changed title or body', () => {
  reason(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', newTest.replace('1, 1', '1, 2')]])), 'Only enabling');
  reason(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', newTest.replace("'target'", "'renamed'")]])), 'Only enabling');
});
test('refuses non-marker edits in test except setup', () => reason(check(new Map([['test/a.test.js', oldTest]]), new Map([['test/a.test.js', newTest.replace('1, 1', '2, 2')]])), 'Only enabling'));
test('refuses changed or deleted other test file', () => {
  const before = new Map([['test/a.test.js', oldTest], ['test/b.test.js', "it('other', () => {});\n"]]);
  reason(check(before, new Map([['test/a.test.js', newTest], ['test/b.test.js', "it('changed', () => {});\n"]])), 'Other test file');
  reason(check(before, new Map([['test/a.test.js', newTest]])), 'Other test file');
});
test('revive refuses product change', () => reason(check(new Map([['test/a.test.js', oldTest], ['src/a.js', 'a\n']]), new Map([['test/a.test.js', newTest], ['src/a.js', 'b\n']])), 'Revive mode'));
test('refuses product line limit', () => reason(check(new Map([['test/a.test.js', oldTest], ['src/a.js', 'a\n']]), new Map([['test/a.test.js', newTest], ['src/a.js', `${'x\n'.repeat(61)}`]]), 'fix'), 'line limit'));
for (const marker of ['NOSONAR', 'eslint-disable', '@ts-ignore', '@ts-nocheck', '@ts-expect-error', 'istanbul ignore', 'c8 ignore', 'it.skip(', 'it.only(', 'process.env.CI']) {
  test(`refuses added ${marker}`, () => reason(check(new Map([['test/a.test.js', oldTest], ['src/a.js', 'const x = 1;\n']]), new Map([['test/a.test.js', newTest], ['src/a.js', `const x = '${marker}';\n`]]), 'fix'), marker === 'it.skip(' ? '.skip(' : marker === 'it.only(' ? '.only(' : marker === 'process.env.CI' ? 'environment' : marker));
}
test('refuses test title with regular-expression characters in product code', () => {
  const title = '3. SUM(a) + COUNT(*) $^{}|[]\\?';
  const old = `it.skip(${JSON.stringify(title)}, () => {});\n`;
  const named = findSkips(old, 'test/a.test.js')[0];
  assert.equal(named.title, title);
  const result = checkDiff({ before: new Map([['test/a.test.js', old], ['src/a.js', 'const x = 1;\n']]), after: new Map([['test/a.test.js', `it(${JSON.stringify(title)}, () => {});\n`], ['src/a.js', `// ${title}\n`]]), files: [{ path: 'test/a.test.js', status: 'M' }, { path: 'src/a.js', status: 'M' }], skip: named, mode: 'fix' });
  reason(result, 'title was added');
});
test('refuses both complete and extensionless test file names in product code', () => {
  const fullName = 'a.test.js';
  const old = "it.skip('file title', () => {});\n";
  const named = findSkips(old, `test/${fullName}`)[0];
  for (const name of [fullName, 'a.test']) {
    reason(checkDiff({ before: new Map([[`test/${fullName}`, old], ['src/a.js', 'const x = 1;\n']]), after: new Map([[`test/${fullName}`, "it('file title', () => {});\n"], ['src/a.js', `const x = '${name}';\n`]]), files: [{ path: `test/${fullName}`, status: 'M' }, { path: 'src/a.js', status: 'M' }], skip: named, mode: 'fix' }), 'file name was added');
  }
});
test('parses script test files containing with', () => {
  const old = "with (context) { it.skip('target', () => {}); }\n";
  const named = findSkips(old, 'test/a.test.js')[0];
  const after = "const setup = true;\nwith (context) { it('target', () => {}); }\n";
  assert.equal(checkDiff({ before: new Map([['test/a.test.js', old]]), after: new Map([['test/a.test.js', after]]), files: [{ path: 'test/a.test.js', status: 'M' }], skip: named, mode: 'setup' }).ok, true);
});
test('broken before map is refused instead of throwing', () => {
  const result = checkDiff({ before: null, after: new Map(), files: [], skip, mode: 'revive' });
  assert.equal(result.ok, false);
  assert.ok(result.reasons.some((item) => item.includes("reading 'keys'")));
});
test('refuses protected paths', () => {
  reason(check(new Map([['test/a.test.js', oldTest], ['package.json', '{}']]), new Map([['test/a.test.js', newTest], ['package.json', '{"x":1}']]), 'fix'), 'Protected path');
});

test('recognizes test folders and test/spec file extensions', () => {
  for (const path of [
    'test/unit.js', 'src/tests/unit.js', 'src/__tests__/unit.js',
    'src/unit.test.js', 'src/unit.spec.js', 'src/unit.test.cjs', 'src/unit.spec.mjs',
    'src/unit.test.jsx', 'src/unit.spec.mjsx',
  ]) {
    const before = new Map([['test/a.test.js', oldTest], [path, 'old\n']]);
    const after = new Map([['test/a.test.js', newTest], [path, 'new\n']]);
    reason(check(before, after, 'fix'), 'Other test file');
  }
});

test('does not classify near-match folders and extensions as test files', () => {
  for (const path of ['src/testing/unit.js', 'src/__tests-old__/unit.js', 'src/unit.testing.js', 'src/unit.specification.js']) {
    const before = new Map([['test/a.test.js', oldTest], [path, 'old\n']]);
    const after = new Map([['test/a.test.js', newTest], [path, 'new\n']]);
    assert.equal(check(before, after, 'fix').ok, true, path);
  }
});

test('protects lock files at the root and in nested folders', () => {
  for (const path of [
    'package-lock.json', 'nested/package-lock.json', 'npm-shrinkwrap.json', 'nested/npm-shrinkwrap.json',
    'yarn.lock', 'nested/yarn.lock', 'pnpm-lock.yaml', 'nested/pnpm-lock.yaml',
    'bun.lock', 'nested/bun.lock', 'bun.lockb', 'nested/bun.lockb', 'nested/custom.lock',
  ]) {
    const before = new Map([['test/a.test.js', oldTest], [path, 'old\n']]);
    const after = new Map([['test/a.test.js', newTest], [path, 'new\n']]);
    reason(check(before, after, 'fix'), 'Protected path');
  }
});

test('does not protect similarly named non-lock files', () => {
  for (const path of ['nested/bun.locked', 'nested/package-lock.json.bak', 'nested/custom.locker']) {
    const before = new Map([['test/a.test.js', oldTest], [path, 'old\n']]);
    const after = new Map([['test/a.test.js', newTest], [path, 'new\n']]);
    assert.equal(check(before, after, 'fix').ok, true, path);
  }
});

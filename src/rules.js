import { parse } from 'acorn';
import { findSkips, enableOne } from './scout.js';

const forbidden = [
  ['NOSONAR', /NOSONAR/i],
  ['eslint-disable', /eslint-disable/i],
  ['@ts-ignore', /@ts-ignore/i],
  ['@ts-nocheck', /@ts-nocheck/i],
  ['@ts-expect-error', /@ts-expect-error/i],
  ['istanbul ignore', /istanbul\s+ignore/i],
  ['c8 ignore', /c8\s+ignore/i],
  ['.skip(', /\.skip\s*\(/],
  ['.only(', /\.only\s*\(/],
  ['CI/test-runner environment check', /process\.env\s*(?:\.|\[)[^;\n]*(?:CI|JEST|VITEST|MOCHA|NODE_TEST|AVA|TAP)/i],
];


function testPath(file) {
  const parts = file.split('/');
  const baseName = parts.at(-1);
  return parts.some((part) => ['test', 'tests', '__tests__'].includes(part))
    || ['.test.js', '.test.jsx', '.test.cjs', '.test.cjsx', '.test.mjs', '.test.mjsx', '.spec.js', '.spec.jsx', '.spec.cjs', '.spec.cjsx', '.spec.mjs', '.spec.mjsx'].some((extension) => baseName.endsWith(extension));
}

function testFile(file, source) {
  try { return findSkips(source, file).length > 0 || testPath(file); }
  catch { return testPath(file); }
}

function protectedFile(file, extra) {
  const lower = file.toLowerCase();
  const baseName = lower.split('/').at(-1);
  const lockFile = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'].includes(baseName) || baseName.endsWith('.lock');
  return /^\.github\//.test(file) || lockFile
    || /(?:^|\/)package\.json$/.test(lower) || lower === 'sonar-project.properties'
    || /(?:^|\/)(?:jest|vitest|mocha|karma|babel|webpack|rollup|vite|eslint|nyc|c8|playwright|tsconfig)(?:\.[^/]*)?$/.test(lower)
    || /(?:^|\/)(?:setup|test-setup|setup-tests)\.[^/]+$/.test(lower)
    || /^dist\//.test(lower) || (extra ?? []).some((item) => file === item || file.startsWith(`${item.replace(/\/$/, '')}/`));
}

function parseSource(source) {
  let error;
  for (const sourceType of ['module', 'script']) {
    try {
      return parse(source, {
        ecmaVersion: 'latest',
        sourceType,
        allowHashBang: true,
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
      });
    } catch (caught) {
      error = caught;
    }
  }
  throw error;
}

function calls(source) {
  const result = [];
  const suites = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === 'CallExpression') {
      const c = node.callee;
      const member = c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier';
      const base = c.type === 'Identifier' ? c.name : member && c.object.type === 'Identifier' ? c.object.name : '';
      const suite = ['describe', 'suite', 'context', 'xdescribe', 'xcontext'].includes(base);
      const test = ['it', 'test', 'specify', 'xit', 'xtest', 'xspecify'].includes(base);
      const titleNode = node.arguments[0];
      const title = titleNode?.type === 'Literal' && typeof titleNode.value === 'string'
        ? titleNode.value
        : titleNode?.type === 'TemplateLiteral' && titleNode.expressions.length === 0
          ? titleNode.quasis[0].value.cooked ?? titleNode.quasis[0].value.raw
          : titleNode ? source.slice(titleNode.start, titleNode.end) : '';
      const parents = [...suites];
      if (test) result.push({ node, title, parents, skipped: base.startsWith('x') || (member && c.property.name === 'skip'), text: source.slice(node.start, node.end) });
      if (suite) {
        suites.push(title);
        for (const arg of node.arguments) walk(arg);
        suites.pop();
        return;
      }
    }
    for (const [key, value] of Object.entries(node)) if (!['start', 'end', 'loc'].includes(key)) walk(value);
  }
  walk(parseSource(source));
  return result;
}

function lineDelta(before, after) {
  const a = before.split('\n'); const b = after.split('\n');
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const common = dp[0][0];
  return { added: b.length - common, removed: a.length - common };
}

function matches(expression, text) { return [...text.matchAll(new RegExp(expression.source, expression.flags.includes('g') ? expression.flags : `${expression.flags}g`))].length; }
function countText(text, value) { return value ? text.split(value).length - 1 : 0; }

function checkDiffBody({ files, before, after, skip, mode, maxProductLines = 60, protectedPaths = [] }) {
  const reasons = [];
  const listed = new Set((files ?? []).filter((item) => item.status !== 'unchanged').map((item) => item.path));
  const actual = new Set([...before.keys(), ...after.keys()].filter((file) => before.get(file) !== after.get(file)));
  if (listed.size !== actual.size || [...listed].some((file) => !actual.has(file))) reasons.push('Changed file list disagrees with before and after.');
  const changed = actual;
  if (!changed.size) reasons.push('No change was made.');
  const skipFile = skip?.file;
  const original = skipFile ? before.get(skipFile) : undefined;
  const updated = skipFile ? after.get(skipFile) : undefined;
  if (!skip || !skipFile || original === undefined || updated === undefined) reasons.push('The named skip or its test file was not found.');
  else {
    try {
      const expected = enableOne(original, skip.file, skip.id);
      const beforeSkips = findSkips(original, skipFile);
      const afterSkips = findSkips(updated, skipFile);
      if (!beforeSkips.some((item) => item.id === skip.id)) reasons.push('The named skip is not present in the original test file.');
      if (mode === 'revive' || mode === 'fix') {
        if (updated !== expected) reasons.push('Only enabling the named skip may change the test file.');
      } else if (mode === 'setup') {
        const expectedCalls = calls(expected);
        const newCalls = calls(updated);
        const target = expectedCalls.find((call) => call.title === skip.title && JSON.stringify(call.parents) === JSON.stringify(skip.parents));
        if (!target) reasons.push('The named test call could not be located in expected content.');
        else {
          const expectedCount = expectedCalls.filter((call) => call.text === target.text && JSON.stringify(call.parents) === JSON.stringify(target.parents)).length;
          const newCount = newCalls.filter((call) => call.text === target.text && JSON.stringify(call.parents) === JSON.stringify(target.parents)).length;
          if (newCount < expectedCount) reasons.push('The enabled named call is missing or changed.');
        }
        const oldLive = calls(original).filter((call) => !call.skipped);
        let cursor = 0;
        for (const old of oldLive) {
          const found = newCalls.findIndex((call, index) => index >= cursor && !call.skipped && call.text === old.text && call.title === old.title && JSON.stringify(call.parents) === JSON.stringify(old.parents));
          if (found < 0) { reasons.push('A live test changed, moved, or was deleted.'); break; }
          cursor = found + 1;
        }
        const skipKey = (item) => JSON.stringify([item.kind, item.title, item.parents]);
        const expectedLeft = findSkips(expected, skipFile).map(skipKey);
        const newLeft = afterSkips.map(skipKey);
        if (JSON.stringify(expectedLeft) !== JSON.stringify(newLeft)) reasons.push('Another skipped test or skipped block was switched on, removed, or added.');
        if (lineDelta(expected, updated).removed > 0) reasons.push('Setup may add text but may not delete existing text.');
      } else reasons.push(`Unknown diff mode: ${mode}.`);
    } catch (error) { reasons.push(`Could not inspect skipped tests: ${error.message}`); }
  }
  for (const file of changed) {
    if (file !== skipFile && testFile(file, before.get(file) ?? after.get(file) ?? '')) reasons.push(`Other test file changed: ${file}.`);
    if (mode === 'revive' && file !== skipFile) reasons.push(`Revive mode may change only the test file: ${file}.`);
    if (protectedFile(file, protectedPaths)) reasons.push(`Protected path changed: ${file}.`);
  }
  let productLines = 0;
  for (const file of changed) {
    const oldText = before.get(file) ?? ''; const newText = after.get(file) ?? '';
    const delta = lineDelta(oldText, newText);
    if (file !== skipFile && !testFile(file, oldText || newText)) {
      productLines += delta.added + delta.removed;
      for (const [label, expression] of forbidden) if (matches(expression, newText) > matches(expression, oldText)) reasons.push(`Forbidden text added: ${label} (${file}).`);
      const title = skip.title ?? '';
      if (title.length > 8 && countText(newText, title) > countText(oldText, title)) reasons.push(`The test title was added to product code: ${file}.`);
      if (skipFile) {
        const baseName = skipFile.split('/').at(-1);
        const names = new Set([baseName, baseName.endsWith('.js') ? baseName.slice(0, -3) : baseName]);
        if ([...names].some((name) => countText(newText, name) > countText(oldText, name))) reasons.push(`The test file name was added to product code: ${file}.`);
      }
      if (matches(/UNSKIP_/g, newText) > matches(/UNSKIP_/g, oldText)) reasons.push(`Forbidden text added: UNSKIP_ (${file}).`);
    } else if (file === skipFile) {
      for (const [label, expression] of forbidden) if (matches(expression, newText) > matches(expression, oldText)) reasons.push(`Forbidden text added: ${label} (${file}).`);
    }
  }
  if (productLines > maxProductLines) reasons.push(`Product changes exceed the ${maxProductLines}-line limit (${productLines}).`);
  return { ok: reasons.length === 0, reasons };
}

export function checkDiff(input) {
  try {
    return checkDiffBody(input);
  } catch (error) {
    let message = 'Unknown error';
    try {
      message = error instanceof Error ? error.message : String(error);
    } catch {}
    return { ok: false, reasons: [`Could not inspect diff: ${message}`] };
  }
}

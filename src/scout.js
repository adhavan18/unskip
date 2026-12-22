import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'acorn';

const testNames = new Set(['it', 'test', 'specify', 'xit', 'xtest', 'xspecify']);
const suiteNames = new Set(['describe', 'suite', 'context', 'xdescribe', 'xcontext']);

function parseSource(source, file) {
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
  throw new SyntaxError(`Could not parse ${file}: ${error.message}`, { cause: error });
}

function titleOf(argument, source) {
  if (!argument) return '';
  if (argument.type === 'Literal' && typeof argument.value === 'string') return argument.value;
  if (argument.type === 'TemplateLiteral' && argument.expressions.length === 0) {
    return argument.quasis[0].value.cooked ?? argument.quasis[0].value.raw;
  }
  return source.slice(argument.start, argument.end);
}

function callName(node) {
  if (node.type !== 'CallExpression') return null;
  const callee = node.callee;
  if (callee.type === 'Identifier') {
    if (testNames.has(callee.name)) return { base: callee.name, skipped: callee.name.startsWith('x'), start: callee.start, end: callee.end };
    if (suiteNames.has(callee.name)) return { base: callee.name, skipped: callee.name.startsWith('x'), start: callee.start, end: callee.end };
  }
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier' && callee.property.name === 'skip' && callee.object.type === 'Identifier') {
    const base = callee.object.name;
    if (testNames.has(base) || suiteNames.has(base)) {
      return { base, skipped: true, start: callee.object.start, end: callee.end };
    }
  }
  return null;
}

function suiteFunction(node) {
  return node.arguments.find((argument) => argument.type === 'FunctionExpression' || argument.type === 'ArrowFunctionExpression');
}

function collectTests(source, file) {
  const ast = parseSource(source, file);
  const found = [];
  const occurrences = new Map();

  function visit(node, parents, skippedParent) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, parents, skippedParent);
      return;
    }

    const call = callName(node);
    if (call) {
      const isSuite = suiteNames.has(call.base.replace(/^x/, ''));
      const kind = isSuite ? 'suite' : 'test';
      const title = titleOf(node.arguments[0], source);
      const nextParents = isSuite ? [...parents, title] : parents;
      {
        const key = JSON.stringify([file, parents, title, kind]);
        const repeat = (occurrences.get(key) ?? 0) + 1;
        occurrences.set(key, repeat);
        const digest = createHash('sha256').update(key).digest('hex').slice(0, 12);
        found.push({
          id: `${digest}${repeat > 1 ? `-${repeat}` : ''}`,
          file,
          line: source.slice(0, node.start).split('\n').length,
          endLine: source.slice(0, node.end).split('\n').length,
          column: node.start - source.lastIndexOf('\n', node.start - 1),
          kind,
          title,
          parents,
          insideSkipped: skippedParent,
          skipped: call.skipped,
          _start: call.start,
          _end: call.end,
          _callStart: node.start,
          _callEnd: node.end,
        });
      }

      const callback = isSuite ? suiteFunction(node) : null;
      if (callback) {
        for (const [key, value] of Object.entries(node)) {
          if (key === 'start' || key === 'end' || key === 'loc' || key === 'range' || key === 'arguments') continue;
          visit(value, nextParents, skippedParent || (isSuite && call.skipped));
        }
        visit(callback, nextParents, skippedParent || (isSuite && call.skipped));
        for (const argument of node.arguments) if (argument !== callback) visit(argument, parents, skippedParent);
        return;
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      visit(value, parents, skippedParent);
    }
  }

  visit(ast, [], false);
  return found;
}

export function findTests(source, file) {
  const tests = collectTests(source, file).filter((test) => test.kind === 'test');
  return tests.map(({ _start, _end, _callStart, _callEnd, ...test }) => test);
}

export function findSkips(source, file) {
  return collectTests(source, file).filter((test) => test.skipped).map(({ _start, _end, _callStart, _callEnd, skipped, ...skip }) => skip);
}

export function enableOne(source, file, id) {
  const skips = collectTests(source, file).filter((item) => item.skipped);
  const selected = skips.find((skip) => skip.id === id);
  if (!selected) throw new Error(`Unknown skip id ${id} in ${file}`);
  const replacements = new Map();
  for (const skip of skips) {
    const isSelected = skip.id === id;
    const isEnclosingSuite = skip.kind === 'suite'
      && skip._callStart < selected._callStart
      && skip._callEnd > selected._callEnd;
    if (!isSelected && !isEnclosingSuite) continue;
    const start = skip._start;
    const end = skip._end;
    const callee = source.slice(start, end);
    if (callee.endsWith('.skip')) replacements.set(start, { end, text: callee.slice(0, -5) });
    else if (/^x(?:it|test|specify|describe|context)$/.test(callee)) replacements.set(start, { end, text: callee.slice(1) });
  }

  let result = source;
  for (const [start, replacement] of [...replacements].sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, start) + replacement.text + result.slice(replacement.end);
  }
  return result;
}

export async function scanRepo(root, dir) {
  const base = path.resolve(root);
  const start = path.resolve(base, dir);
  const files = [];
  const unreadable = [];

  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      unreadable.push({ file: path.relative(base, current).split(path.sep).join('/'), reason: error.message });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) files.push(full);
    }
  }

  await walk(start);
  files.sort((a, b) => path.relative(base, a).localeCompare(path.relative(base, b)));
  const skips = [];
  for (const filePath of files) {
    const file = path.relative(base, filePath).split(path.sep).join('/');
    try {
      skips.push(...findSkips(await readFile(filePath, 'utf8'), file));
    } catch (error) {
      unreadable.push({ file, reason: error.message });
    }
  }
  return { skips, unreadable };
}

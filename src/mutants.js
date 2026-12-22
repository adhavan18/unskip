import { createHash } from 'node:crypto';
import { parse } from 'acorn';

const replacements = new Map([
  ['===', '!=='], ['!==', '==='], ['==', '!='], ['!=', '=='],
  ['<', '<='], ['<=', '<'], ['>', '>='], ['>=', '>'],
  ['&&', '||'], ['||', '&&'], ['+', '-'], ['-', '+'],
]);

function parseSource(source) {
  for (const sourceType of ['module', 'script']) {
    try {
      return parse(source, { ecmaVersion: 'latest', sourceType, allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true });
    } catch {}
  }
  return null;
}

function lineStarts(source) {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') starts.push(index + 1);
  }
  return starts;
}

function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (starts[middle] <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function overlapsChosenLine(node, starts, chosenLines) {
  if (!chosenLines) return true;
  const first = lineAt(starts, node.start);
  const last = lineAt(starts, node.end);
  let low = 0;
  let high = chosenLines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (chosenLines[middle] < first) low = middle + 1;
    else high = middle;
  }
  return low < chosenLines.length && chosenLines[low] <= last;
}

function hasLoopExit(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasLoopExit);
  if (node !== null && /Function(Expression|Declaration)$/.test(node.type) || node?.type === 'ArrowFunctionExpression') return false;
  if (node.type === 'BreakStatement' || node.type === 'ReturnStatement') return true;
  return Object.entries(node).some(([key, value]) => !['start', 'end', 'loc', 'range'].includes(key) && value && typeof value === 'object' && hasLoopExit(value));
}

function operatorRange(source, node) {
  const gapStart = node.left.end;
  const gap = source.slice(gapStart, node.right.start);
  const index = gap.indexOf(node.operator);
  return index < 0 ? null : [gapStart + index, gapStart + index + node.operator.length];
}

function mutations(source, file, options) {
  const ast = parseSource(source);
  if (!ast) throw new SyntaxError(`Could not parse ${file}`);
  const lines = options?.lines;
  const starts = lineStarts(source);
  const chosenLines = lines ? [...lines].sort((a, b) => a - b) : null;
  const protectedRanges = [];
  const nodes = [];

  function visit(node, parent = null) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, parent);
      return;
    }
    if (typeof node.type !== 'string') return;
    if (!overlapsChosenLine(node, starts, chosenLines)) return;
    nodes.push({ node, parent });
    if (node.type === 'ImportDeclaration' || node.type === 'ImportExpression' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration' || node.type === 'ExportAllDeclaration') {
      protectedRanges.push([node.start, node.end]);
    }
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require') protectedRanges.push([node.start, node.end]);
    if (node.type === 'ExpressionStatement' && node.directive === 'use strict') protectedRanges.push([node.start, node.end]);
    if (node.type === 'ThrowStatement' && (node.argument?.type === 'TemplateLiteral' || node.argument?.type === 'Literal' && typeof node.argument.value === 'string')) protectedRanges.push([node.argument.start, node.argument.end]);
    for (const [key, value] of Object.entries(node)) {
      if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      if (value && typeof value === 'object') visit(value, node);
    }
  }
  visit(ast);

  const candidates = [];
  function add(kind, start, end, after) {
    const line = lineAt(starts, start);
    if (lines && !lines.has(line)) return;
    if (protectedRanges.some(([left, right]) => start < right && end > left)) return;
    const before = source.slice(start, end);
    if (before === after) return;
    const digest = createHash('sha256').update(JSON.stringify([file, line, kind, start, end, before, after])).digest('hex').slice(0, 12);
    candidates.push({ id: digest, file, line, kind, before, after, start, end });
  }

  for (const { node, parent } of nodes) {
    if (node.type === 'BinaryExpression' || node.type === 'LogicalExpression') {
      const range = operatorRange(source, node);
      const operator = node.operator;
      const replacement = replacements.get(operator);
      if (range && replacement && (operator !== '+' && operator !== '-' || node.left.type === 'Literal' && typeof node.left.value === 'number' || node.right.type === 'Literal' && typeof node.right.value === 'number')) {
        const kind = ['===', '!==', '==', '!=', '<', '<=', '>', '>='].includes(operator)
          ? 'comparison'
          : operator === '&&' || operator === '||' ? 'logical' : 'arithmetic';
        add(kind, range[0], range[1], replacement);
      }
    }
    if (node.type === 'IfStatement' || node.type === 'WhileStatement' || node.type === 'ConditionalExpression') {
      if (node.type !== 'WhileStatement' || hasLoopExit(node.body)) {
        add('negate-condition', node.test.start, node.test.end, `!(${source.slice(node.test.start, node.test.end)})`);
      }
    }
    if (node.type === 'Literal' && (node.value === true || node.value === false)) add('boolean', node.start, node.end, String(!node.value));
    if (node.type === 'ReturnStatement' && node.argument) add('return-undefined', node.argument.start, node.argument.end, 'undefined');
    const isPropertyKey = ['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent?.type) && parent.key === node;
    if (node.type === 'Literal' && typeof node.value === 'number' && !isPropertyKey) add('number-plus-one', node.start, node.end, String(node.value + 1));
    if (node.type === 'ExpressionStatement' && (node.expression.type === 'CallExpression' || node.expression.type === 'AssignmentExpression')) add('delete-statement', node.start, node.end, ';');
  }
  candidates.sort((a, b) => a.start - b.start || a.end - b.end || a.kind.localeCompare(b.kind));
  return candidates;
}

export function mutants(source, file, { lines } = {}) {
  return mutations(source, file, { lines });
}

export function stillParses(source) {
  return parseSource(source) !== null;
}

export function applyMutant(source, mutant) {
  if (source.slice(mutant.start, mutant.end) !== mutant.before) throw new Error('Mutant does not match source');
  return source.slice(0, mutant.start) + mutant.after + source.slice(mutant.end);
}

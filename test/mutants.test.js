import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMutant, mutants, stillParses } from '../src/mutants.js';

const kinds = (source) => new Set(mutants(source, 'sample.js').map((mutant) => mutant.kind));

test('emits every mutation family and applyMutant applies one change', () => {
  const source = `function f(a, b) {\n  if (a === b && a < 4) return true ? 1 + a : false;\n  while (a > 2) a = a - 1;\n  return a;\n}\ncall();`;
  const found = mutants(source, 'sample.js');
  assert.deepEqual(new Set(found.map((mutant) => mutant.kind)), new Set([
    'comparison', 'logical', 'arithmetic', 'negate-condition', 'boolean', 'return-undefined', 'number-plus-one', 'delete-statement',
  ]));
  assert.ok(found.every((mutant) => applyMutant(source, mutant) !== source));
  assert.deepEqual(found, mutants(source, 'sample.js'));
  assert.ok(found.every((mutant) => mutant.id.length === 12));
});

test('swaps each requested operator and only changes plus or minus with numeric literal operand', () => {
  for (const [before, after] of [['===', '!=='], ['!==', '==='], ['==', '!='], ['!=', '=='], ['<', '<='], ['<=', '<'], ['>', '>='], ['>=', '>'], ['&&', '||'], ['||', '&&']]) {
    const item = mutants(`a ${before} b;`, 'f.js').find((mutant) => ['comparison', 'logical'].includes(mutant.kind));
    assert.ok(item, before);
    assert.equal(item.after.trim(), after);
  }
  assert.equal(mutants('a + b;', 'f.js').some((item) => item.kind === 'arithmetic'), false);
  assert.equal(mutants('a + 2;', 'f.js').find((item) => item.kind === 'arithmetic').after.trim(), '-');
  assert.equal(mutants('2 - a;', 'f.js').find((item) => item.kind === 'arithmetic').after.trim(), '+');
});

test('negates conditional controls, flips booleans, replaces returns and increments numbers', () => {
  const source = 'if (ready) run(); const x = ok ? true : false; while (x) wait(); function f() { return 8; }';
  const found = mutants(source, 'f.js');
  assert.equal(found.filter((item) => item.kind === 'negate-condition').length, 2);
  assert.ok(found.some((item) => item.kind === 'boolean' && item.before === 'true' && item.after === 'false'));
  assert.ok(found.some((item) => item.kind === 'boolean' && item.before === 'false' && item.after === 'true'));
  assert.ok(found.some((item) => item.kind === 'return-undefined' && item.before === '8'));
  assert.ok(found.some((item) => item.kind === 'number-plus-one' && item.before === '8' && item.after === '9'));
});

test('deletes call and assignment expression statements', () => {
  const found = mutants('call(); value = 2; const x = call();', 'f.js').filter((item) => item.kind === 'delete-statement');
  assert.deepEqual(found.map((item) => item.before), ['call();', 'value = 2;']);
  assert.deepEqual(found.map((item) => item.after), [';', ';']);
});

test('never mutates protected syntax, throw string messages, invalid syntax, or no-op values', () => {
  const source = `'use strict';\nimport x from 'x';\nexport const y = require('y');\nconst dynamic = import('module');\nthrow 'message';\nthrow ` + "`message ${true}`" + `;\nconst z = 1;`;
  const found = mutants(source, 'f.js');
  assert.ok(found.every((item) => !item.before.includes('message')));
  assert.ok(found.every((item) => !/use strict|import|export|require/.test(item.before)));
  assert.ok(found.every((item) => applyMutant(source, item) !== source));
  for (const item of found) assert.doesNotThrow(() => mutants(applyMutant(source, item), 'f.js'));
  assert.throws(() => mutants('const =', 'bad.js'), SyntaxError);
});

test('finds operators between parenthesized operands and leaves literals in keys, templates, and regexes alone', () => {
  const source = 'const result = (a) && (b); const object = { 12: 34, [13]: 35 }; const text = `12`; const pattern = /12/;';
  const found = mutants(source, 'f.js');
  assert.ok(found.some((item) => item.kind === 'logical' && item.before === '&&'));
  const keyStart = source.indexOf('12:');
  const computedKeyStart = source.indexOf('[13]') + 1;
  const templateStart = source.indexOf('`12`') + 1;
  const regexStart = source.indexOf('/12/') + 1;
  assert.ok(found.every((item) => item.kind !== 'number-plus-one' || ![keyStart, computedKeyStart, templateStart, regexStart].includes(item.start)));
});

test('does not negate while conditions without a break or return', () => {
  const source = 'while (ready) { work(); } while (ready) { if (done) break; } while (ready) { return; }';
  const found = mutants(source, 'f.js').filter((item) => item.kind === 'negate-condition');
  assert.deepEqual(found.map((item) => item.before).sort(), ['done', 'ready', 'ready']);
});

test('stillParses validates a changed source without coupling it to candidate generation', () => {
  assert.equal(stillParses('const value = (1 + 2);'), true);
  assert.equal(stillParses('const ='), false);
});

test('handles a generated 1 MB source with 600 chosen lines under three seconds', { timeout: 15000 }, () => {
  const source = '1;\n'.repeat(349525) + '\n';
  const chosen = new Set(Array.from({ length: 600 }, (_, index) => index * 20 + 1));
  const started = performance.now();
  const found = mutants(source, 'large.js', { lines: chosen });
  assert.ok(performance.now() - started < 3000);
  assert.ok(found.length > 0);
  assert.ok(found.every((item) => chosen.has(item.line)));
});

test('line filter restricts mutations and reports the source line', () => {
  const source = 'call();\nreturnValue = 1;\ncallAgain();';
  const found = mutants(source, 'f.js', { lines: new Set([2]) });
  assert.ok(found.length > 0);
  assert.ok(found.every((item) => item.line === 2));
  assert.deepEqual(mutants(source, 'f.js', { lines: new Set() }), []);
});

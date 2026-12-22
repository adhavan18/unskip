import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { runAgent } from '@future-agi/omega-core';
import { judge, reviewer, readAnswer, checkQuotes } from '../src/agents.js';

const judgeSchema = { type: 'object', properties: { verdict: { type: 'string', enum: ['fix', 'setup', 'wrong-test', 'unfinished', 'unproven'] }, why: { type: 'string' }, quotes: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, text: { type: 'string' } }, required: ['file', 'text'], additionalProperties: false } }, question: { type: 'string' } }, required: ['verdict', 'why', 'quotes', 'question'], additionalProperties: false };

test('Omega agents have no tools and accept scripted JSON answers', async () => {
  const model = scriptedModel({ turns: ['{"verdict":"fix","why":"source is wrong","quotes":[{"file":"src/a.js","text":"return\\tfalse;"}],"question":""}'] });
  const response = await runAgent(judge(model.id), 'test failed; source line: return false;', { providers: [model] });
  assert.deepEqual(judge(model.id).tools, []);
  assert.deepEqual(reviewer(model.id).tools, []);
  const answer = readAnswer(response.content, judgeSchema);
  assert.equal(answer.verdict, 'fix');
  assert.equal(checkQuotes(answer, () => 'return\tfalse;').verdict, 'fix');
  assert.equal(checkQuotes(answer, () => 'return true;').verdict, 'unproven');
  assert.throws(() => readAnswer('not json', judgeSchema), /valid JSON/);
  assert.equal(readAnswer('```json {"verdict":"unproven","why":"","quotes":[],"question":""} ```', judgeSchema).verdict, 'unproven');
});

test('quotes that are not in the project are thrown out, and one real quote is needed', () => {
  const real = { file: 'src/a.js', text: 'return false;' };
  const made = { file: 'src/a.js', text: 'return maybe;' };
  const read = () => 'function a() { return false; }';
  assert.deepEqual(checkQuotes({ verdict: 'fix', quotes: [made, real] }, read), { verdict: 'fix', quotes: [real] });
  assert.equal(checkQuotes({ verdict: 'fix', quotes: [made] }, read).verdict, 'unproven');
  assert.equal(checkQuotes({ verdict: 'fix', quotes: [{ file: 'src/a.js', text: '  ' }] }, read).verdict, 'unproven');
});

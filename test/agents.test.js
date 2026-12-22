import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { runAgent } from '@future-agi/omega-core';
import { judge, reviewer, readAnswer, checkQuotes } from '../src/agents.js';

const judgeSchema = { type: 'object', properties: { verdict: { type: 'string', enum: ['fix', 'setup', 'wrong-test', 'unfinished', 'unproven'] }, why: { type: 'string' }, quotes: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, text: { type: 'string' } }, required: ['file', 'text'], additionalProperties: false } }, question: { type: 'string' } }, required: ['verdict', 'why', 'quotes', 'question'], additionalProperties: false };

test('Omega agents have no tools and accept scripted JSON answers', async () => {
  for (const item of [judge, reviewer]) assert.deepEqual(item.tools, []);
  const model = scriptedModel({ turns: ['{"verdict":"fix","why":"source is wrong","quotes":[{"file":"src/a.js","text":"return false;"}],"question":""}'] });
  const response = await runAgent(judge, 'test failed; source line: return false;', { providers: [model] });
  const answer = readAnswer(response.content, judgeSchema);
  assert.equal(answer.verdict, 'fix');
  assert.equal(checkQuotes(answer, () => 'return false;').verdict, 'fix');
  assert.equal(checkQuotes(answer, () => 'different').verdict, 'unproven');
  assert.throws(() => readAnswer('not json', judgeSchema), /valid JSON/);
});

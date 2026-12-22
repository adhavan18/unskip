import {
  agentStep, createOmega, defineWorkflow, inputStep, tool, toolStep, workflowEdge,
} from '@future-agi/omega-core';
import { judge, reviewer } from './agents.js';

const next = (value) => ({ condition: { path: 'output.content.next', equals: value } });

// Every step gets the id of the skipped test and answers with `next`, the way to go on.
// What the steps found out is kept in the case file.
export function createCrew({ steps, model, journal }) {
  const step = (id, execute, input = {}) => ({
    tool: tool({
      name: id,
      description: `unskip: ${id}`,
      inputSchema: { type: 'object', additionalProperties: true },
      annotations: { idempotent: true },
      execute,
    }),
    input: { id: '{{input.id}}', ...input },
  });
  const work = {
    run: step('run', steps.run),
    history: step('history', steps.history),
    brief: step('brief', steps.brief),
    weigh: step('weigh', steps.weigh, { first: '{{nodes.judge_a.content}}', second: '{{nodes.judge_b.content}}' }),
    make_1: step('make_1', (input) => steps.make({ ...input, attempt: 1 })),
    check_1: step('check_1', (input) => steps.check({ ...input, attempt: 1 })),
    make_2: step('make_2', (input) => steps.make({ ...input, attempt: 2 })),
    check_2: step('check_2', (input) => steps.check({ ...input, attempt: 2 })),
    make_3: step('make_3', (input) => steps.make({ ...input, attempt: 3 })),
    check_3: step('check_3', (input) => steps.check({ ...input, attempt: 3 })),
    dossier: step('dossier', steps.dossier),
    accept: step('accept', steps.accept, { answer: '{{nodes.review.content}}' }),
    merge: step('merge', steps.merge),
    finish: step('finish', steps.finish),
  };
  const [judgeAgent, reviewAgent] = [judge(model.id), reviewer(model.id)];
  const retry = { maxAttempts: 2, backoffMs: 30000 };

  const workflow = defineWorkflow({
    id: 'unskip',
    name: 'One skipped test',
    steps: [
      inputStep(),
      ...Object.entries(work).map(([id, item]) => toolStep(id, item.tool, { arguments: item.input })),
      agentStep('judge_a', judgeAgent, { input: '{{nodes.brief.content.text}}', retry }),
      agentStep('judge_b', judgeAgent, { input: '{{nodes.brief.content.text}}', retry }),
      agentStep('review', reviewAgent, { input: '{{nodes.dossier.content.text}}', retry }),
    ],
    edges: [
      workflowEdge('input', 'run'),
      workflowEdge('run', 'history', next('history')),
      workflowEdge('run', 'finish', next('finish')),
      workflowEdge('history', 'make_1', next('make')),
      workflowEdge('history', 'brief', next('judge')),
      workflowEdge('brief', 'judge_a'),
      workflowEdge('judge_a', 'judge_b'),
      workflowEdge('judge_b', 'weigh'),
      workflowEdge('weigh', 'make_1', next('make')),
      workflowEdge('weigh', 'finish', next('finish')),
      ...[1, 2, 3].flatMap((n) => [
        workflowEdge(`make_${n}`, `check_${n}`),
        workflowEdge(`check_${n}`, 'dossier', next('review')),
        workflowEdge(`check_${n}`, 'finish', next('finish')),
        ...(n < 3 ? [workflowEdge(`check_${n}`, `make_${n + 1}`, next('again'))] : []),
      ]),
      workflowEdge('dossier', 'review'),
      workflowEdge('review', 'accept'),
      workflowEdge('accept', 'merge', next('merge')),
      workflowEdge('accept', 'finish', next('finish')),
      workflowEdge('merge', 'finish'),
    ],
    entryNodeIds: ['input'],
    outputNodeId: 'finish',
  });
  const app = createOmega({
    providers: [model],
    agents: [judgeAgent, reviewAgent],
    tools: Object.values(work).map((item) => item.tool),
    journal,
  });
  return { app, workflow };
}

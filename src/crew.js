import {
  agentStep, createOmega, defineWorkflow, inputStep, tool, toolStep, workflowEdge,
} from '@future-agi/omega-core';
import { judge, reviewer } from './agents.js';

// A change that the referee or the reviewer sends back is tried again with their reasons in hand.
const ATTEMPTS = [1, 2, 3];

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
    ...Object.fromEntries(ATTEMPTS.flatMap((n) => [
      [`make_${n}`, step(`make_${n}`, (input) => steps.make({ ...input, attempt: n }))],
      [`check_${n}`, step(`check_${n}`, (input) => steps.check({ ...input, attempt: n }))],
      [`dossier_${n}`, step(`dossier_${n}`, steps.dossier)],
      [`accept_${n}`, step(`accept_${n}`, (input) => steps.accept({ ...input, attempt: n }), { answer: `{{nodes.review_${n}.content}}` })],
    ])),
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
      ...ATTEMPTS.map((n) => agentStep(`review_${n}`, reviewAgent, { input: `{{nodes.dossier_${n}.content.text}}`, retry })),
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
      ...ATTEMPTS.flatMap((n) => [
        workflowEdge(`make_${n}`, `check_${n}`),
        workflowEdge(`check_${n}`, `dossier_${n}`, next('review')),
        workflowEdge(`check_${n}`, 'finish', next('finish')),
        workflowEdge(`dossier_${n}`, `review_${n}`),
        workflowEdge(`review_${n}`, `accept_${n}`),
        workflowEdge(`accept_${n}`, 'merge', next('merge')),
        workflowEdge(`accept_${n}`, 'finish', next('finish')),
        ...(n < ATTEMPTS.length ? [
          workflowEdge(`check_${n}`, `make_${n + 1}`, next('again')),
          workflowEdge(`accept_${n}`, `make_${n + 1}`, next('again')),
        ] : []),
      ]),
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

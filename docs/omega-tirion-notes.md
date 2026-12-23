> notes from trying the tools before the build, 21 december.

# Verified by running (Omega 1.9.0, Tirion 0.5.0, WSL, 21 Dec)

## Omega
```js
import { SqliteWorkflowRunStore, FileOmegaDurableTaskJournalStore, createWorkflowCheckpointer, createOmega,
  defineWorkflow, agent, agentStep, tool, toolStep, inputStep, outputStep, chatCompletionsModel } from "@future-agi/omega-core";
import { scriptedModel } from "@future-agi/omega-core/testing"; // offline: {id, turns:[fn|string]}
const store = await SqliteWorkflowRunStore.open(path);
const checkpointer = createWorkflowCheckpointer({ store });
const app = createOmega({ providers, agents, tools,
  journal: { store: new FileOmegaDurableTaskJournalStore(file), runId: "night-1" } });
const s = await app.getWorkflowState(threadId, { checkpointer });
if (s?.status !== "succeeded") await app.runWorkflow(flow, { item }, { threadId, checkpointer, onEvent });
```
- One thread per skipped test. Check status first: running a finished thread starts a new run.
- Keep the journal on. Without it, a kill between "tool returned" and "checkpoint written" reruns the tool.
- Worker tools need `annotations: { idempotent: true }` or Omega refuses to rerun an interrupted call.
- We must do ourselves: worktree reset, orphan kill (pid + start time), readable log, one-copy lock (flock).
- Night budget: createSpendBudgetLedger({ policy, initialSpend }) + createSpendBudgetedModelProvider(model, ledger); save ledger.snapshot().

## Tirion
- `--cd` does NOT confine edits. Always run inside bwrap with only the worktree and Tirion's runtime folder writable.
- Exit 0 does not mean it worked. Judge the git diff, never the exit code or its own summary.
- Exit codes: 0 ok, 1 failed, 2 usage, 3 not found, 75 connection lost (retry), 130 interrupted, 143 timeout.
- After a crash: fresh session in a clean worktree.
```
tirion --prompt "$P" --cd "$WT" --timeout 1200 --access workspace --prompt-permission-mode allow-and-record \
  --shell-sandbox external --max-model-requests 40 --in-process --no-memory-auto-save --format result-json --result-file out.json
```

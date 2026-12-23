import { safeNightPath } from './folders.js';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  createWorkflowCheckpointer, FileOmegaDurableTaskJournalStore, SqliteWorkflowRunStore,
} from '@future-agi/omega-core';
import { openCases } from './cases.js';
import { createCrew } from './crew.js';
import { createLedger } from './ledger.js';
import { openLog, readLog } from './log.js';
import { oneAtATime } from './lock.js';
import { identity, isAlive } from './processes.js';
import { createProject } from './project.js';
import { findSkips, scanRepo } from './scout.js';
import { createSteps } from './steps.js';

const CREWS = 3;
const WATCH_EVERY = 10 * 60 * 1000;

const readJson = (file, otherwise) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : otherwise);
function writeJson(file, value) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1));
  renameSync(`${file}.tmp`, file);
}

async function inParallel(items, count, work) {
  let next = 0;
  await Promise.all(Array.from({ length: count }, async () => {
    while (next < items.length) { const item = items[next]; next += 1; await work(item); }
  }));
}

function takeLock(file) {
  const other = readJson(file, null);
  if (other && isAlive(other)) throw new Error(`Another night is running (process ${other.pid}).`);
  writeJson(file, identity(process.pid));
}

const rank = { passes: 0, 'uses-expect': 0, fails: 1 };

// Runs every skipped test once and puts the promising ones first. Written down once, so that a
// restart goes on with the same list.
async function makePlan({ file, project, target, options, parts, log, ledger }) {
  const saved = readJson(file, null);
  if (saved) return saved;
  const { skips } = await scanRepo(project.runDir, target.testDir);
  const wanted = skips.filter((skip) => !options.only?.length || options.only.includes(`${skip.file}:${skip.line}`));
  log.write({ type: 'scouted', total: skips.length, wanted: wanted.length });
  const found = [];
  await inParallel(wanted, 6, async (skip) => {
    const known = await ledger.known(skip);
    const result = known ? null : await project.using(() => parts.runSkip({ root: project.runDir, skip, target, times: 1 }));
    found.push({ skip, known, glance: result?.verdict });
  });
  const place = new Map(wanted.map((skip, i) => [skip.id, i]));
  found.sort((a, b) => Number(Boolean(a.known)) - Number(Boolean(b.known))
    || (rank[a.glance] ?? 2) - (rank[b.glance] ?? 2) || place.get(a.skip.id) - place.get(b.skip.id));
  const plan = found.slice(0, options.limit ?? found.length);
  const counts = {};
  for (const item of plan) { const key = item.known ? 'known' : item.glance; counts[key] = (counts[key] ?? 0) + 1; }
  log.write({ type: 'planned', total: plan.length, counts });
  writeJson(file, plan);
  return plan;
}

// SonarQube lets some rules pass for very small changes. Many small merges can still add up to a branch that fails.
async function checkBranch({ parts, project, log, merged }) {
  if (!parts.branchGate || !merged) return;
  try {
    const { base } = await project.refresh();
    log.write({ type: 'branch-gate', commit: base, ...await parts.branchGate(base) });
  } catch (error) {
    log.write({ type: 'error', step: 'branch-gate', message: String(error.message).slice(0, 500) });
  }
}

// The list is done but the shift is not: look for tests that somebody switched off meanwhile.
async function keepWatch({ until, project, target, log, plan, handle, planFile }) {
  if (!until || Date.now() >= until) return;
  log.write({ type: 'watching', until: new Date(until).toISOString() });
  while (Date.now() < until) {
    await new Promise((resolve) => { setTimeout(resolve, Math.min(WATCH_EVERY, Math.max(0, until - Date.now()))); });
    let base;
    let skips;
    try {
      ({ base } = await project.refresh());
      ({ skips } = await scanRepo(project.runDir, target.testDir));
    } catch (error) {
      // No network for a moment is no reason to go home. The next look tries again.
      log.write({ type: 'error', step: 'watch', message: String(error.message).slice(0, 500) });
      continue;
    }
    const fresh = skips.filter((skip) => !plan.some((item) => item.skip.id === skip.id)).map((skip) => ({ skip }));
    log.write({ type: 'looked', commit: base, fresh: fresh.length });
    plan.push(...fresh);
    if (fresh.length) writeJson(planFile, plan);
    await inParallel(fresh, CREWS, handle);
  }
}

export async function runNight({ root, name, target, options = {}, parts, model }) {
  const stateDir = safeNightPath(path.join(root, 'state'), name);
  const workDir = path.join(root, 'work');
  const runDir = safeNightPath(path.join(root, 'runs'), name);
  for (const dir of [stateDir, workDir, runDir]) mkdirSync(dir, { recursive: true });
  takeLock(path.join(root, 'state', 'lock.json'));

  const logFile = path.join(runDir, 'night.jsonl');
  const before = readLog(logFile).events;
  const done = new Set();
  const reopened = new Set();
  for (const { type, id } of before) {
    if (type === 'finished') done.add(id);
    if (type === 'reopened') { done.delete(id); reopened.add(id); }
  }
  const log = openLog(logFile);
  let stopping = false;
  const stop = () => {
    stopping = true;
    log.write({ type: 'process-stop', reason: 'asked to stop' });
    parts.processes.stopAll();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  const orphans = parts.processes.stopAll();
  if (!before.length) log.write({ type: 'night-start', project: target.name });
  log.write({ type: 'process-start', pid: process.pid, resumed: before.length > 0, done: done.size, orphans, ...options.account });

  try {
    const project = createProject({ repo: path.resolve(root, target.repo), workDir, target, log, measure: parts.runSuite, patiently: parts.patiently });
    await project.refresh();
    const ledger = createLedger({ file: path.join(root, 'state', 'ledger.json'), project, target });
    const plan = await makePlan({ file: path.join(stateDir, 'plan.json'), project, target, options, parts, log, ledger });
    const releases = await parts.prepareReleases({ target, cacheDir: path.join(root, 'state', 'releases') }).catch((error) => {
      log.write({ type: 'error', step: 'releases', message: error.message });
      return [];
    });
    const cases = openCases(path.join(stateDir, 'cases'));
    const steps = createSteps({
      project, target, log, cases, workDir, dry: options.dry, parts: { ...parts, releases, oneMerge: oneAtATime() },
    });
    const { app, workflow } = createCrew({
      steps, model: model({ project, log }),
      journal: { store: new FileOmegaDurableTaskJournalStore(path.join(stateDir, 'journal.jsonl')), runId: name },
    });
    const checkpointer = createWorkflowCheckpointer({ store: await SqliteWorkflowRunStore.open(path.join(stateDir, 'omega.sqlite')) });

    const handle = async ({ skip, known }) => {
      const { id } = skip;
      if (stopping || done.has(id)) return;
      if (known) { log.write({ type: 'finished', id, verdict: known, reason: 'Nothing changed since an earlier night.' }); return; }
      const now = findSkips(readFileSync(path.join(project.runDir, skip.file), 'utf8'), skip.file).find((item) => item.id === id);
      const item = cases.read(id);
      if (now) cases.save(id, { skip: now });
      else if (!item.skip) { log.write({ type: 'finished', id, verdict: 'gone', reason: 'The test is no longer switched off.' }); return; }
      const threadId = reopened.has(id) ? `${name}:${id}:2` : `${name}:${id}`;
      let failure = null;
      try {
        const thread = await app.getWorkflowState(threadId, { checkpointer });
        if (thread) log.write({ type: 'resumed', id, next: thread.nextNodeIds });
        const result = thread?.status === 'succeeded' ? thread : await app.runWorkflow(workflow, { id }, {
          threadId, checkpointer,
          onEvent: (event) => {
            if (event.kind === 'workflow.step.finished') log.write({ type: 'step', id, step: event.nodeId });
            if (event.kind === 'workflow.step.failed') failure = `${event.nodeId}: ${event.step?.error}`;
          },
        });
        if (result.status !== 'succeeded') throw new Error(failure ?? result.status);
        await ledger.add(skip, cases.read(id).verdict);
      } catch (error) {
        log.write({ type: 'error', id, step: 'workflow', message: String(error.message).slice(0, 2000) });
        if (!cases.read(id).merged) cases.save(id, { verdict: 'unproven', reason: 'Something broke in our own work. It is tried again next night.' });
        await steps.finish({ id });
      }
    };
    await inParallel(plan, CREWS, handle);
    // A repair often settles more than the test it was made for. Tests without an answer get one more look
    // when the product has changed since they ran.
    await inParallel(plan, CREWS, async ({ skip }) => {
      const { id } = skip;
      const { verdict, seen } = cases.read(id);
      if (reopened.has(id) || verdict !== 'unproven' || !seen) return;
      if (!await project.productChanged(seen, project.current().base)) return;
      log.write({ type: 'reopened', id, reason: 'the product was repaired since it ran' });
      reopened.add(id);
      done.delete(id);
      await handle({ skip });
    });
    await keepWatch({ until: options.until, project, target, log, plan, handle, planFile: path.join(stateDir, 'plan.json') });
    await checkBranch({ parts, project, log, merged: plan.some(({ skip }) => cases.read(skip.id).merged) });
    log.write({ type: 'night-end', finished: plan.length });
  } finally {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
}

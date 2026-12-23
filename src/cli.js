#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { run } from './exec.js';
import { askTirion } from './fixer.js';
import { createGitHub } from './github.js';
import { history } from './history.js';
import { dropTirionCache } from './leftovers.js';
import { atMost } from './lock.js';
import { readLog } from './log.js';
import { failedConditions, gateAndMerge } from './merger.js';
import { runNight } from './night.js';
import { answered, withPauses } from './pause.js';
import { openProcesses } from './processes.js';
import { referee } from './referee.js';
import { prepareReleases } from './releases.js';
import { buildReport } from './report.js';
import { runSkip } from './runner.js';
import { createSonar } from './sonar.js';
import { runSuite } from './suite.js';
import { readTarget } from './target.js';
import { overNetwork } from './network.js';
import { safeNightPath } from './folders.js';
import { tirionModel } from './tirion-model.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NETWORK_LIMIT = 5 * 60 * 1000;
const help = `unskip finds out what the skipped tests of a project hide.

  node src/cli.js run    --target alasql --night 2026-12-22 [--until 06:30]
                         [--only file:line] [--limit n] [--dry]
                         [--profile name] [--model id]
  node src/cli.js report --target alasql --night 2026-12-22

--target is a name in targets/ (targets/alasql.json is also accepted). The same command again goes
on where a stopped night left off. --until keeps watch for newly skipped tests when the list is done
early. --dry stops before the pull request. --profile and --model choose
which of Tirion's accounts and models does the work. UNSKIP_GH may name the GitHub command line tool when it
is not called gh.`;

function nextTime(text) {
  if (!text) return undefined;
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error(`Not a time of day: ${text}`);
  const [hours, minutes] = text.split(':').map(Number);
  const time = new Date();
  time.setHours(hours, minutes, 0, 0);
  if (time <= new Date()) time.setDate(time.getDate() + 1);
  return time.getTime();
}

function writeReport({ name, target, rootDir, runDir = safeNightPath(path.join(rootDir, 'runs'), name) }) {
  const dir = runDir;
  const { events } = readLog(path.join(dir, 'night.jsonl'));
  const { html, markdown } = buildReport({ events, target, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  writeFileSync(path.join(dir, 'report.html'), html);
  writeFileSync(path.join(dir, 'report.md'), markdown);
  console.log(`runs/${name}/report.html`);
}

export function signInProblem(status, profile) {
  if (status.timedOut) return 'Tirion did not say in two minutes whether it is signed in. Try again.';
  return status.code === 0 ? null : `Tirion is not signed in. Run: tirion auth login ${profile}`;
}

export async function main(argv = process.argv.slice(2), rootDir = root) {
  const { positionals: [command], values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      target: { type: 'string' }, night: { type: 'string' }, only: { type: 'string', multiple: true },
      limit: { type: 'string' }, dry: { type: 'boolean' }, until: { type: 'string' },
      profile: { type: 'string', default: 'openai_codex' }, model: { type: 'string' },
    },
  });
  if (!['run', 'report'].includes(command) || !values.target) {
    console.log(help);
    return 2;
  }
  let runsDir;
  let stateDir;
  try {
    runsDir = safeNightPath(path.join(rootDir, 'runs'), values.night);
    stateDir = safeNightPath(path.join(rootDir, 'state'), values.night);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  let target;
  try { target = await readTarget(values.target, path.join(rootDir, 'targets')); }
  catch (error) {
    console.error(error.message);
    return 2;
  }
  if (command === 'report') { writeReport({ name: values.night, target, rootDir, runDir: runsDir }); return 0; }

  const status = await run(['tirion', 'auth', 'status', values.profile], { cwd: rootDir, timeoutMs: 2 * 60 * 1000 });
  const refusal = signInProblem(status, values.profile);
  if (refusal) throw new Error(refusal);

  const repoGit = path.join(path.resolve(rootDir, target.repo), '.git');
  const processes = openProcesses(path.join(rootDir, 'state', 'processes'));
  const outDir = path.join(stateDir, 'tirion');
  mkdirSync(outDir, { recursive: true });
  let log = null;
  const note = (event) => log?.write(event);
  const askOnce = async (options) => {
    let pid = null;
    try {
      return await askTirion({ repoGit, outDir, profile: values.profile, model: values.model, ...options, onStart: (value) => { pid = value; if (pid) processes.add(pid); } });
    } finally { if (pid) processes.remove(pid); }
  };
  const streak = { count: 0 };
  const patiently = (step) => withPauses(() => overNetwork(step, {
    failed: (result) => !answered(result), text: (result) => result.tail, log: note,
  }), { log: note, streak });
  const fixers = atMost(2);
  const gh = process.env.UNSKIP_GH ?? 'gh';
  const online = (step) => overNetwork(step, {
    failed: (result) => result.code !== 0, text: (result) => (result.timedOut ? 'timed out' : result.stderr), log: note,
  });
  const github = createGitHub({
    allowed: [target.github],
    run: (argv, options) => online(() => run(argv[0] === 'gh' ? [gh, ...argv.slice(1)] : argv, { timeoutMs: NETWORK_LIMIT, ...options })),
  });
  const sonar = createSonar();

  await runNight({
    root: rootDir, name: values.night, target,
    options: { only: values.only, limit: values.limit && Number(values.limit), dry: values.dry, until: nextTime(values.until),
      account: { profile: values.profile, model: values.model } },
    model: (night) => { log = night.log; return tirionModel({ ask: askOnce, patiently, readDir: night.project.readDir, using: night.project.using }); },
    parts: {
      processes, runSkip, runSuite, history, referee, prepareReleases,
      fix: ({ dir, id, prompt }) => fixers(() => patiently(() => askOnce({ dir, id, prompt, binPath: target.path }))),
      patiently: online, findMerged: github.findMerged,
      branchGate: async (sha) => {
        const result = await sonar.mainResult({ projectKey: target.projectKey, sha });
        return { gate: result.gate, failed: failedConditions(result) };
      },
      cleanUp: (dir) => dropTirionCache({ dir, run: (argv) => run(argv, { cwd: rootDir, timeoutMs: 60000 }) }),
      gateAndMerge: (options) => gateAndMerge({ ...options, github, sonar }),
    },
  });
  writeReport({ name: values.night, target, rootDir, runDir: runsDir });
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (error) => { console.error(error.message); process.exit(1); });
}

#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { run } from './exec.js';
import { askTirion } from './fixer.js';
import { createGitHub } from './github.js';
import { history } from './history.js';
import { oneAtATime } from './lock.js';
import { readLog } from './log.js';
import { gateAndMerge } from './merger.js';
import { runNight } from './night.js';
import { withPauses } from './pause.js';
import { openProcesses } from './processes.js';
import { referee } from './referee.js';
import { prepareReleases } from './releases.js';
import { buildReport } from './report.js';
import { runSkip } from './runner.js';
import { createSonar } from './sonar.js';
import { runSuite } from './suite.js';
import { readTarget } from './target.js';
import { tirionModel } from './tirion-model.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const help = `unskip finds out what the skipped tests of a project hide.

  node src/cli.js run    --target targets/alasql.json --night 2026-12-22 [--until 06:30]
                         [--only file:line] [--limit n] [--dry]
  node src/cli.js report --target targets/alasql.json --night 2026-12-22

The same command again goes on where a stopped night left off. --until keeps watch for newly skipped
tests when the list is done early. --dry stops before the pull request.
UNSKIP_GH may name the GitHub command line tool when it is not called gh.`;

function nextTime(text) {
  if (!text) return undefined;
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error(`Not a time of day: ${text}`);
  const [hours, minutes] = text.split(':').map(Number);
  const time = new Date();
  time.setHours(hours, minutes, 0, 0);
  if (time <= new Date()) time.setDate(time.getDate() + 1);
  return time.getTime();
}

function writeReport({ name, target }) {
  const dir = path.join(root, 'runs', name);
  const { events } = readLog(path.join(dir, 'night.jsonl'));
  const { html, markdown } = buildReport({ events, target, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  writeFileSync(path.join(dir, 'report.html'), html);
  writeFileSync(path.join(dir, 'report.md'), markdown);
  console.log(`runs/${name}/report.html`);
}

async function main() {
  const { positionals: [command], values } = parseArgs({
    allowPositionals: true,
    options: {
      target: { type: 'string' }, night: { type: 'string' }, only: { type: 'string', multiple: true },
      limit: { type: 'string' }, dry: { type: 'boolean' }, until: { type: 'string' },
    },
  });
  if (!['run', 'report'].includes(command) || !values.target || !/^[\w.-]+$/.test(values.night ?? '')) {
    console.log(help);
    process.exitCode = 2;
    return;
  }
  const target = await readTarget(path.resolve(root, values.target));
  if (command === 'report') { writeReport({ name: values.night, target }); return; }

  const status = await run(['tirion', 'auth', 'status', 'openai_codex'], { cwd: root, timeoutMs: 20000 });
  if (status.code !== 0) throw new Error('Tirion is not signed in. Run: tirion auth login openai_codex');

  const repoGit = path.join(path.resolve(root, target.repo), '.git');
  const processes = openProcesses(path.join(root, 'state', 'processes'));
  const outDir = path.join(root, 'state', values.night, 'tirion');
  mkdirSync(outDir, { recursive: true });
  let log = null;
  const ask = (options) => withPauses(async () => {
    let pid = null;
    try {
      return await askTirion({ repoGit, outDir, ...options, onStart: (value) => { pid = value; if (pid) processes.add(pid); } });
    } finally { if (pid) processes.remove(pid); }
  }, { log: (event) => log?.write(event) });
  const oneFixer = oneAtATime();
  const gh = process.env.UNSKIP_GH ?? 'gh';
  const github = createGitHub({
    allowed: [target.github],
    run: (argv, options) => run(argv[0] === 'gh' ? [gh, ...argv.slice(1)] : argv, options),
  });
  const sonar = createSonar();

  await runNight({
    root, name: values.night, target,
    options: { only: values.only, limit: values.limit && Number(values.limit), dry: values.dry, until: nextTime(values.until) },
    model: (night) => { log = night.log; return tirionModel({ ask, readDir: night.project.readDir, using: night.project.using }); },
    parts: {
      processes, runSkip, runSuite, history, referee, prepareReleases,
      fix: ({ dir, id, prompt }) => oneFixer(() => ask({ dir, id, prompt })),
      gateAndMerge: (options) => gateAndMerge({ ...options, github, sonar }),
    },
  });
  writeReport({ name: values.night, target });
}

main().then(() => process.exit(process.exitCode ?? 0), (error) => { console.error(error.message); process.exit(1); });

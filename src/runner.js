import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rm, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from './exec.js';
import { sandboxArgv } from './sandbox.js';
import { enableOne, findTests } from './scout.js';
import { readCases } from './junit.js';

function findCase(xml, skip, position = 1) {
  const matching = readCases(xml).filter((item) => item.title === skip.title && JSON.stringify(item.parents) === JSON.stringify(skip.parents));
  const lineMatches = matching.filter((item) => item.line === skip.line);
  return lineMatches.length === 1 ? lineMatches[0] : matching[position - 1] ?? null;
}


async function runTest({ root, skip, target, times, sandbox, enable }) {
  const sourcePath = path.resolve(root, skip.file);
  const original = await readFile(sourcePath, 'utf8');
  const tests = findTests(original, skip.file).filter((item) => item.title === skip.title && JSON.stringify(item.parents) === JSON.stringify(skip.parents));
  const selected = tests.find((item) => item.id === skip.id) ?? tests.find((item) => item.line === skip.line);
  if (!selected) throw new Error(`Could not locate test ${skip.title} in ${skip.file}`);
  const sameTitlePosition = tests.indexOf(selected) + 1;
  const activeSkip = selected;
  const runFile = enable ? path.join(path.dirname(sourcePath), `${path.basename(sourcePath).replace(/\.js$/, '')}.unskip-${skip.id}.js`) : sourcePath;
  const temp = await mkdtemp(path.join(os.tmpdir(), 'unskip-run-'));
  const junit = path.join(temp, 'results.xml');
  const countPath = path.join(temp, 'assertions');
  const preload = path.resolve(new URL('./preload.cjs', import.meta.url).pathname);
  const results = [];
  try {
    if (enable) await writeFile(runFile, enableOne(original, skip.file, skip.id));
    for (let index = 0; index < times; index += 1) {
      await rm(junit, { force: true });
      await rm(countPath, { force: true });
      const env = { ...target.env, UNSKIP_FILE: runFile, UNSKIP_FROM: String(selected.line), UNSKIP_TO: String(selected.endLine), UNSKIP_OUT: countPath };
      const command = [...target.command, '--preload', preload, '--reporter=junit', `--reporter-outfile=${junit}`, `./${path.relative(root, runFile).split(path.sep).join('/')}`];
      const argv = sandbox ? sandboxArgv(command, { dir: root, env, path: target.path, binds: [{ path: temp, write: true }, { path: preload, write: false }] }) : command;
      const result = await run(argv, { cwd: root, env: { ...process.env, ...env, PATH: [target.path, process.env.PATH].filter(Boolean).join(path.delimiter) }, timeoutMs: target.timeoutMs });
      let testCase;
      try { testCase = findCase(await readFile(junit, 'utf8'), activeSkip, sameTitlePosition); } catch {}
      let assertions = 0;
      try { assertions = Number(await readFile(countPath, 'utf8')) || 0; } catch {}
      if (assertions === 0) assertions = Number(`${result.stdout}\\n${result.stderr}`.match(/(\d+) expect\(\) calls/)?.[1] ?? 0);
      const outcome = result.timedOut ? 'timeout' : testCase?.status === 'skipped' ? 'not-run' : testCase ? (testCase.status === 'failed' ? 'fail' : result.code !== 0 || result.signal ? 'broken-file' : 'pass') : 'broken-file';
      const message = (testCase?.message || result.stderr || result.stdout).slice(0, 4000);
      results.push({ outcome, message, assertions, ms: result.ms });
      if (index > 0 && outcome !== results[0].outcome) {
        while (results.length < times) results.push({ outcome: 'not-run', message: '', assertions: 0, ms: 0 });
        break;
      }
    }
  } finally {
    if (enable) await rm(runFile, { force: true });
    await rm(temp, { recursive: true, force: true });
  }
  const outcomes = results.map((item) => item.outcome);
  let verdict = 'not-run';
  if (outcomes.length && outcomes.some((outcome) => outcome !== outcomes[0])) verdict = 'flaky';
  else if (outcomes.length && outcomes.every((outcome) => outcome === 'pass')) verdict = results.some((item) => item.assertions === 0) ? 'hollow' : 'passes';
  else if (outcomes.length && outcomes.every((outcome) => outcome === 'fail')) verdict = 'fails';
  return { id: skip.id, runs: results, verdict };
}

export async function runSkip(options) {
  return runTest({ ...options, times: options.times ?? 5, sandbox: options.sandbox ?? true, enable: true });
}

export async function runNamed(options) {
  return runTest({ ...options, times: options.times ?? 5, sandbox: options.sandbox ?? true, enable: false });
}

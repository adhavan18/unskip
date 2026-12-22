import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from './exec.js';
import { sandboxArgv } from './sandbox.js';
import { readCases } from './junit.js';

function escapeRegex(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function matchingLcov(content, builtFile) {
  const expected = builtFile.replaceAll('\\', '/');
  let active = false;
  const lines = new Set();
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith('SF:')) active = line.slice(3).replaceAll('\\', '/').endsWith(expected);
    else if (active && line.startsWith('DA:')) {
      const [lineNo, hits] = line.slice(3).split(',').map(Number);
      if (hits > 0) lines.add(lineNo);
    }
  }
  return lines;
}

async function runCoverage({ root, file, title, target, temp, label, sandbox, junit = false }) {
  const dir = path.join(temp, label);
  const name = path.join(dir, 'lcov.info');
  const junitPath = path.join(dir, 'results.xml');
  const command = [...target.command, '--coverage', '--coverage-reporter=lcov', `--coverage-dir=${dir}`, ...(junit ? ['--reporter=junit', `--reporter-outfile=${junitPath}`] : []), '-t', title, `./${file}`];
  const argv = sandbox ? sandboxArgv(command, { dir: root, binds: [{ path: temp, write: true }], env: target.env, path: target.path }) : command;
  await run(argv, { cwd: root, env: { ...process.env, ...target.env, PATH: [target.path, process.env.PATH].filter(Boolean).join(path.delimiter) }, timeoutMs: target.timeoutMs });
  try {
    const lines = matchingLcov(await readFile(name, 'utf8'), target.builtFile);
    return { lines, cases: junit ? readCases(await readFile(junitPath, 'utf8')) : [] };
  } catch (error) { throw new Error(`Coverage run ${label} did not produce required output: ${error.message}`, { cause: error }); }
}

export async function linesOnlyThisTestRuns({ root, file, parents, title, target, sandbox = true }) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'unskip-coverage-'));
  try {
    const fullTitle = [...parents, title].join(' ');
    const only = await runCoverage({ root, file, title: `^${escapeRegex(fullTitle)}$`, target, temp, label: 'only', sandbox, junit: true });
    if (only.cases.length !== 1 || only.cases[0].file !== file || only.cases[0].title !== title || JSON.stringify(only.cases[0].parents) !== JSON.stringify(parents)) {
      throw new Error(`Coverage only run did not run exactly ${file}: ${fullTitle}`);
    }
    const none = await runCoverage({ root, file, title: '(?!)', target, temp, label: 'none', sandbox });
    return new Set([...only.lines].filter((line) => !none.lines.has(line)));
  } finally { await rm(temp, { recursive: true, force: true }); }
}

import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from './exec.js';
import { sandboxArgv } from './sandbox.js';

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

async function runCoverage({ root, file, target, temp, label, sandbox, only }) {
  const dir = path.join(temp, label);
  const name = path.join(dir, 'lcov.info');
  const command = [...target.command, '--coverage', '--coverage-reporter=lcov', `--coverage-dir=${dir}`, ...(only ? ['-t', only] : []), `./${file}`];
  const argv = sandbox ? sandboxArgv(command, { dir: root, binds: [{ path: temp, write: true }], env: target.env, path: target.path }) : command;
  await run(argv, { cwd: root, env: { ...process.env, ...target.env, PATH: [target.path, process.env.PATH].filter(Boolean).join(path.delimiter) }, timeoutMs: target.timeoutMs });
  try {
    const lines = matchingLcov(await readFile(name, 'utf8'), target.builtFile);
    if (!lines.size) throw new Error(`Coverage run ${label} has no lines for ${target.builtFile}`);
    return lines;
  } catch (error) { throw new Error(`Coverage run ${label} did not produce required output: ${error.message}`, { cause: error }); }
}

async function generatedLines(root, target) {
  const files = target.generated ?? [];
  const lines = new Set();
  for (const file of files) {
    for (const line of (await readFile(path.resolve(root, file), 'utf8')).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length > 3) lines.add(trimmed);
    }
  }
  return lines;
}

// The lines this test runs by itself, without those that run when its file is only loaded.
export async function linesThisTestRuns({ root, skip, target, sandbox = true }) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'unskip-coverage-'));
  try {
    const name = [...skip.parents, skip.title].join(' ').replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    const options = { root, file: skip.file, target, temp, sandbox };
    const ran = await runCoverage({ ...options, label: 'alone', only: `${name}$` });
    const loaded = await runCoverage({ ...options, label: 'loaded', only: `no-test-${randomUUID()}` }).catch(() => new Set());
    return new Set([...ran].filter((line) => !loaded.has(line)));
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export async function linesOnlyThisTestRuns({ root, file, before, target, suiteLines, sandbox = true }) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'unskip-coverage-'));
  const source = path.resolve(root, file);
  const copy = path.join(path.dirname(source), `${path.basename(source, path.extname(source))}.without-${randomUUID()}${path.extname(source)}`);
  try {
    const withTest = await runCoverage({ root, file, target, temp, label: 'with-test', sandbox });
    await writeFile(copy, before);
    const withoutFile = path.relative(root, copy).split(path.sep).join('/');
    const withoutTest = await runCoverage({ root, file: withoutFile, target, temp, label: 'without-test', sandbox });
    let lines = new Set([...withTest].filter((line) => !withoutTest.has(line)));
    let scope = 'file';
    let reach;
    if (suiteLines instanceof Set) {
      const suiteExclusive = new Set([...withTest].filter((line) => !suiteLines.has(line)));
      if (suiteExclusive.size) {
        lines = suiteExclusive;
        scope = 'suite';
        reach = suiteExclusive.size;
      } else {
        reach = 0;
      }
    }
    if (!target.generated?.length) return { lines, onlyGenerated: false, scope, reach };
    const builtLines = (await readFile(path.resolve(root, target.builtFile), 'utf8')).split(/\r?\n/);
    const generated = await generatedLines(root, target);
    const filtered = new Set([...lines].filter((line) => {
      const text = builtLines[line - 1]?.trim() ?? '';
      return text.length <= 3 || !generated.has(text);
    }));
    return filtered.size ? { lines: filtered, onlyGenerated: false, scope, reach } : { lines, onlyGenerated: true, scope, reach };
  } finally {
    await rm(copy, { force: true });
    await rm(temp, { recursive: true, force: true });
  }
}

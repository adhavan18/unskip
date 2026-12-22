import { readFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { glob } from 'node:fs/promises';
import { run } from './exec.js';
import { sandboxArgv } from './sandbox.js';
import { readCases } from './junit.js';
import { oneAtATime } from './lock.js';

const serializeSuiteRuns = oneAtATime();

function suiteCases(xml) {
  const counts = new Map();
  return readCases(xml).map(({ file, parents, title, status }) => {
    const identity = `${file}\0${parents.join(' > ')}\0${title}`;
    const count = (counts.get(identity) ?? 0) + 1;
    counts.set(identity, count);
    return { key: `${file} > ${[...parents, title].filter(Boolean).join(' > ')} #${count}`, status };
  });
}

async function suiteFiles(root, target) {
  const found = new Set();
  for (const pattern of target.suite) {
    const entries = await Array.fromAsync(glob(pattern, { cwd: root }));
    for (const file of entries) found.add(file.split(path.sep).join('/'));
  }
  return [...found].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

async function runSuiteUnlocked({ root, target, shards = 6, sandbox = true, coverage = false }) {
  if (!Number.isSafeInteger(shards) || shards < 1) throw new TypeError('shards must be a positive integer');
  const files = await suiteFiles(root, target);
  const groups = Array.from({ length: Math.min(shards, Math.max(files.length, 1)) }, () => []);
  files.forEach((file, index) => groups[index % groups.length].push(file));
  const temp = await mkdtemp(path.join(os.tmpdir(), 'unskip-suite-'));
  const result = { passed: new Set(), failed: new Set(), skipped: new Set(), missing: new Set() };
  const suiteLines = new Set();
  let completeCoverage = coverage;
  try {
    const shardCases = await Promise.all(groups.map(async (group, index) => {
      if (!group.length) return { cases: [], missing: [] };
      const junit = path.join(temp, `shard-${index}.xml`);
      const coverageDir = path.join(temp, `coverage-${index}`);
      const command = [...target.command, '--reporter=junit', `--reporter-outfile=${junit}`,
        ...(coverage ? ['--coverage', '--coverage-reporter=lcov', `--coverage-dir=${coverageDir}`] : []),
        ...group.map((file) => `./${file}`)];
      const argv = sandbox ? sandboxArgv(command, { dir: root, binds: [{ path: temp, write: true }], env: target.env, path: target.path }) : command;
      const resultRun = await run(argv, { cwd: root, env: { ...process.env, ...target.env, PATH: [target.path, process.env.PATH].filter(Boolean).join(path.delimiter) }, timeoutMs: target.timeoutMs });
      let xml;
      try { xml = await readFile(junit, 'utf8'); } catch (error) { throw new Error(`Suite shard ${index} did not produce JUnit output (exit ${resultRun.code}): ${resultRun.stderr || error.message}`); }
      const cases = suiteCases(xml);
      const present = new Set(readCases(xml).map((item) => item.file));
      if (coverage) {
        try {
          const lcov = await readFile(path.join(coverageDir, 'lcov.info'), 'utf8');
          const expected = target.builtFile.replaceAll('\\', '/');
          let active = false;
          let shardHasLines = false;
          for (const line of lcov.split(/\r?\n/)) {
            if (line.startsWith('SF:')) active = line.slice(3).replaceAll('\\', '/').endsWith(expected);
            else if (active && line.startsWith('DA:')) {
              const [lineNo, hits] = line.slice(3).split(',').map(Number);
              if (hits > 0) {
                suiteLines.add(lineNo);
                shardHasLines = true;
              }
            }
          }
          if (!shardHasLines) completeCoverage = false;
        } catch { completeCoverage = false; }
      }
      return { cases, missing: group.filter((file) => !present.has(file)) };
    }));
    for (const shard of shardCases) {
      for (const item of shard.cases) result[item.status].add(item.key);
      for (const file of shard.missing) result.missing.add(file);
    }
    result.missing = new Set([...result.missing].sort((left, right) => left < right ? -1 : left > right ? 1 : 0));
    if (!result.passed.size) throw new Error('Suite run had no passed testcases');
    if (result.missing.size * 4 > files.length) throw new Error(`Suite run is missing more than a quarter of files: ${[...result.missing].join(', ')}`);
    if (coverage) result.lines = completeCoverage ? suiteLines : undefined;
    return result;
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export function runSuite(options) {
  return serializeSuiteRuns(() => runSuiteUnlocked(options));
}

export function regressions(before, after) {
  if (!before.passed.size || !after.passed.size) throw new Error('Regression comparison requires passed tests on both sides');
  const lostTests = [...before.passed].filter((item) => !after.passed.has(item));
  const newlyMissing = [...(after.missing ?? [])].filter((file) => !(before.missing ?? new Set()).has(file)).map((file) => `${file} > (whole file)`);
  return [...lostTests, ...newlyMissing];
}

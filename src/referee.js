import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withoutRepair } from './repair-check.js';
import { run } from './exec.js';
import { changes } from './worktree.js';
import { checkDiff } from './rules.js';
import { runNamed } from './runner.js';
import { runSuite, regressions } from './suite.js';
import { linesOnlyThisTestRuns, linesThisTestRuns } from './coverage.js';
import { mutants, applyMutant, stillParses } from './mutants.js';
import { sandboxArgv } from './sandbox.js';
import { bugCheck } from './bugcheck.js';
import { glob } from 'node:fs/promises';

const BUGS = 8;

async function snapshots(dir, base, files) {
  const before = new Map();
  const after = new Map();
  for (const item of files) {
    const file = item.path;
    try {
      const result = await run(['git', 'show', `${base}:${file}`], { cwd: dir });
      if (result.code === 0) before.set(file, result.stdout);
    } catch {}
    try { after.set(file, await readFile(path.join(dir, file), 'utf8')); } catch {}
  }
  return { before, after };
}

async function exampleLocation(dir, target, line) {
  const before = line.before?.trim() ?? '';
  if (before.length <= 12) return line;
  const roots = target.productPaths?.length ? target.productPaths : ['src/'];
  const matches = [];
  for (const root of roots) {
    const pattern = path.isAbsolute(root) ? path.join(root, '**/*') : path.join(dir, root, '**/*');
    for await (const file of glob(pattern, { nodir: true })) {
      let content;
      try { content = await readFile(file, 'utf8'); } catch { continue; }
      const lines = content.split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].trim() === before) matches.push({ file, line: index + 1 });
      }
    }
  }
  return matches.length === 1 ? { ...line, file: path.relative(dir, matches[0].file).split(path.sep).join('/'), line: matches[0].line } : line;
}

export async function referee({ dir, skip, target, mode, base, baseline, deps = {} }) {
  if (!baseline.trusted) {
    const ran = baseline.passed.size + (baseline.failed?.size ?? 0) + (baseline.skipped?.size ?? 0);
    if (ran && baseline.passed.size / ran < 0.9) throw new Error("The project's own tests do not pass; build it first.");
  }
  const getChanges = deps.changes ?? changes;
  const check = deps.checkDiff ?? checkDiff;
  const buildRun = deps.run ?? run;
  const named = deps.runNamed ?? runNamed;
  const suiteRun = deps.runSuite ?? runSuite;
  const compare = deps.regressions ?? regressions;
  const coverage = deps.linesOnlyThisTestRuns ?? linesOnlyThisTestRuns;
  const mutate = deps.mutants ?? mutants;
  const apply = deps.applyMutant ?? applyMutant;
  const checkMutants = deps.bugCheck ?? bugCheck;
  const changed = await getChanges(dir, base);
  const maps = deps.snapshots ? await deps.snapshots(dir, base, changed.files) : await snapshots(dir, base, changed.files);
  const diff = check({ ...maps, files: changed.files, skip, mode, protectedPaths: target.protectedPaths });
  if (!diff.ok) return { ok: false, reasons: diff.reasons, bugCheck: null };
  const buildCommand = [...target.build];
  const buildCall = [sandboxArgv(buildCommand, { dir, env: target.env, path: target.path }), { cwd: dir, timeoutMs: target.timeoutMs, env: { ...process.env, ...target.env, PATH: [target.path, process.env.PATH].filter(Boolean).join(path.delimiter) } }];
  const built = await buildRun(...buildCall);
  if (built.code !== 0 || built.timedOut) return { ok: false, reasons: [`Build failed: ${built.stderr || built.stdout}`], bugCheck: null };
  const namedResult = await named({ root: dir, skip, target, times: 5 });
  if (!['passes', 'uses-expect'].includes(namedResult.verdict)) return { ok: false, reasons: [[`The test itself: ${namedResult.verdict}.`, namedResult.runs?.find((item) => item.message)?.message].filter(Boolean).join('\n')], bugCheck: null };
  let after = await suiteRun({ root: dir, target });
  let lost = compare(baseline, after);
  const unsteady = [];
  if (lost.length) {
    const firstLost = lost;
    after = await suiteRun({ root: dir, target });
    const secondLost = compare(baseline, after);
    const repeated = new Set(secondLost);
    lost = firstLost.filter((item) => repeated.has(item));
    const firstSet = new Set(firstLost);
    unsteady.push(...firstLost.filter((item) => !repeated.has(item)), ...secondLost.filter((item) => !firstSet.has(item)));
    if (lost.length) return { ok: false, reasons: [`Regressions: ${lost.join(', ')}`], bugCheck: null, unsteady };
  }
  const inTests = (file) => file.path.startsWith(`${target.testDir}/`);
  if (mode === 'fix') {
    const files = changed.files.filter((file) => !inTests(file));
    const outcome = await (deps.withoutRepair ?? withoutRepair)({
      dir, base, files, builtFile: target.builtFile,
      build: async () => { const result = await buildRun(...buildCall); return result.code === 0 && !result.timedOut; },
      test: async () => (await named({ root: dir, skip, target, times: 1 })).verdict,
    });
    const proven = files.length > 0 && outcome === 'fails';
    const checked = { proven, tried: 1, caught: proven ? 1 : 0, onlyThisTest: proven ? 1 : 0, suiteSize: after.passed.size, scope: 'repair', example: null, unsteady };
    return { ok: proven, reasons: proven ? [] : [`With the repair taken out the test should fail, but it is: ${outcome}.`], bugCheck: checked, unsteady };
  }
  const builtPath = path.resolve(dir, target.builtFile);
  const readBuilt = deps.readBuilt ?? ((file) => readFile(file, 'utf8'));
  const writeBuilt = deps.writeBuilt ?? writeFile;
  const original = await readBuilt(builtPath);
  let checked;
  try {
    const testFolder = `${path.dirname(skip.file).replaceAll('\\\\', '/')}/`;
    const suiteLines = changed.files.some((file) => !file.path.startsWith(testFolder)) ? undefined : baseline.lines;
    let coverageResult = await coverage({ root: dir, file: skip.file, before: maps.before.get(skip.file), target, suiteLines });
    let candidates = mutate(original, target.builtFile, { lines: coverageResult.lines });
    if (!candidates.length && coverageResult.scope === 'suite') {
      const { reach } = coverageResult;
      coverageResult = { ...await coverage({ root: dir, file: skip.file, before: maps.before.get(skip.file), target }), reach };
      candidates = mutate(original, target.builtFile, { lines: coverageResult.lines });
    }
    let example = null;
    const testCatches = new Map();
    const checkedSuiteSize = after.passed.size;
    let byAssertion = false;
    const probes = {
      runTest: async (mutant) => {
        const broken = apply(original, mutant);
        if (!stillParses(broken)) return 'error';
        await writeBuilt(builtPath, broken);
        try {
          const result = await named({ root: dir, skip, target, times: 1 });
          if (byAssertion && result.verdict === 'fails' && !/AssertionError|expect\(/.test(result.runs?.[0]?.message ?? '')) return 'error';
          if (result.verdict === 'fails' && !testCatches.has(mutant.id)) {
            const beforeLines = original.split(/\r?\n/);
            const afterLines = broken.split(/\r?\n/);
            testCatches.set(mutant.id, await exampleLocation(dir, target, { file: target.builtFile, line: mutant.line, before: beforeLines[mutant.line - 1], after: afterLines[mutant.line - 1] }));
          }
          return result.verdict === 'fails' ? 'fail' : result.verdict === 'passes' ? 'pass' : 'error';
        } catch { return 'error'; }
        finally { await writeBuilt(builtPath, original); }
      },
      runSuite: async (mutant) => {
        await writeBuilt(builtPath, apply(original, mutant));
        try {
          const result = await suiteRun({ root: dir, target });
          const firstLost = compare(baseline, result);
          if (!firstLost.length) {
            if (!example && testCatches.has(mutant.id)) example = testCatches.get(mutant.id);
            return 'pass';
          }
          if (firstLost.length / baseline.passed.size > 0.2) return 'fail';
          const repeated = compare(baseline, await suiteRun({ root: dir, target }));
          const repeatedSet = new Set(repeated);
          const firstSet = new Set(firstLost);
          const confirmed = firstLost.filter((item) => repeatedSet.has(item));
          unsteady.push(...firstLost.filter((item) => !repeatedSet.has(item)), ...repeated.filter((item) => !firstSet.has(item)));
          return confirmed.length ? 'fail' : 'pass';
        } catch { return 'error'; }
        finally { await writeBuilt(builtPath, original); }
      },
    };
    checked = await checkMutants({ candidates, max: BUGS, wanted: 1, ...probes });
    if (!checked.proven && checked.tried < BUGS) {
      // A test like a neighbour has few lines or none to itself, so it gets bugs anywhere on its way.
      // There a crash proves little: one of its own assertions has to notice.
      byAssertion = true;
      const seen = new Set(candidates.map((mutant) => mutant.id));
      const lines = await (deps.linesThisTestRuns ?? linesThisTestRuns)({ root: dir, skip, target });
      const more = mutate(original, target.builtFile, { lines }).filter((mutant) => !seen.has(mutant.id));
      const second = await checkMutants({ candidates: more, max: 2 * BUGS, wanted: 1, firstCatch: true, ...probes });
      checked = { ...second, tried: checked.tried + second.tried };
      coverageResult = { ...coverageResult, scope: 'path', onlyGenerated: false };
    }
    checked = { ...checked, suiteSize: checkedSuiteSize, example, onlyGenerated: coverageResult.onlyGenerated, scope: coverageResult.scope, reach: coverageResult.reach, unsteady };
  } finally { await writeBuilt(builtPath, original); }
  return { ok: checked.proven, reasons: checked.proven ? [] : [checked.tried ? `It noticed none of the ${checked.tried} bugs we planted.` : 'We found no place to plant a bug for it.'], bugCheck: checked, unsteady };
}

import { cp, mkdir, readFile, rm, symlink, mkdtemp, writeFile } from 'node:fs/promises';
import { enableOne } from './scout.js';
import { compareVersion } from './releases.js';
import path from 'node:path';

function dateLabel(date) {
  if (!date) return '';
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function releaseValue(release) { return { version: release.version, date: release.date }; }

function outcomeOf(result) {
  const value = result?.outcome ?? result?.runs?.[0]?.outcome ?? result?.verdict;
  if (value === 'pass' || value === 'passes') return 'pass';
  if (value === 'fail' || value === 'fails') return 'fail';
  if (value === 'unusable' || value === 'broken-file' || value === 'unreachable' || value === 'not-run') return 'unusable';
  return 'unusable';
}

async function runRelease({ release, skip, root, target, runIn: invoke, times, workDir }) {
  const work = await fsMkdtemp(workDir);
  try {
    await cp(path.join(root, 'test'), path.join(work, 'test'), { recursive: true });
    await cp(path.join(root, 'package.json'), path.join(work, 'package.json'));
    await symlink(path.join(root, 'node_modules'), path.join(work, 'node_modules'), 'dir');
    for (const file of target.releases.files) {
      const destination = path.join(work, file);
      await mkdir(path.dirname(destination), { recursive: true });
      await cp(path.join(release.dir, file), destination);
    }
    if (skip.id) {
      const destination = path.join(work, skip.file);
      const source = await readFile(destination, 'utf8');
      await writeFile(destination, enableOne(source, skip.file, skip.id));
    }
    try {
      const result = await invoke({ root: work, skip, target, release, times, sandbox: true, enable: false });
      const outcome = outcomeOf(result);
      if (outcome !== 'unusable') return { outcome };
      const why = result?.why ?? result?.runs?.[0]?.message ?? result?.runs?.[0]?.why;
      return { outcome, ...(why ? { why: String(why).slice(0, 300) } : {}) };
    } catch (error) { return { outcome: 'unusable', why: String(error?.message ?? error).slice(0, 300) }; }
  } catch (error) { return { outcome: 'unusable', why: String(error?.message ?? error).slice(0, 300) }; }
  finally { await rm(work, { recursive: true, force: true }); }
}

async function fsMkdtemp(workDir) {
  await mkdir(workDir, { recursive: true });
  return mkdtemp(path.join(workDir, 'release-'));
}

export async function history({ skip, root, target, releases, runIn, times = 1, workDir = path.resolve(new URL('..', import.meta.url).pathname, 'work', 'history') }) {
  const invoke = runIn ?? (async (options) => (await import('./runner.js')).runNamed(options));
  const sorted = [...releases].sort((a, b) => compareVersion(a.version, b.version));
  const outcomes = new Array(sorted.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, sorted.length) }, async () => {
    while (next < sorted.length) {
      const index = next++;
      const release = sorted[index];
      outcomes[index] = { ...releaseValue(release), ...await runRelease({ release, skip, root, target, runIn: invoke, times, workDir }) };
    }
  }));
  const usable = outcomes.filter((item) => item.outcome !== 'unusable');
  const couldNotRun = outcomes.length - usable.length;
  let shape = 'unknown'; let since; let lastGood; let firstBad; let lastBad;
  if (usable.length >= 3) {
    const values = usable.map((item) => item.outcome);
    if (values.every((value) => value === 'pass')) { shape = 'always-passed'; since = releaseValue(usable[0]); }
    else if (values.every((value) => value === 'fail')) shape = 'never-passed';
    else {
      const firstPass = values.indexOf('pass');
      const lastPass = values.lastIndexOf('pass');
      const transition = values.slice(0, firstPass).every((x) => x === 'fail') && values.slice(firstPass).every((x) => x === 'pass');
      const stopped = values.slice(0, lastPass + 1).every((x) => x === 'pass') && values.slice(lastPass + 1).every((x) => x === 'fail');
      if (transition) { shape = 'started-passing'; since = releaseValue(usable[firstPass]); lastBad = releaseValue(usable[firstPass - 1]); }
      else if (stopped) { shape = 'stopped-passing'; lastGood = releaseValue(usable[lastPass]); firstBad = releaseValue(usable[lastPass + 1]); }
      else shape = 'mixed';
    }
  }
  return { outcomes, shape, since, lastGood, firstBad, lastBad, couldNotRun };
}

export function sentence(result) {
  const label = (release) => `${release.version}${dateLabel(release.date) ? ` (${dateLabel(release.date)})` : ''}`;
  const suffix = result.couldNotRun ? ` ${result.couldNotRun} could not be run.` : '';
  const tried = (result.outcomes ?? []).filter((item) => item.outcome !== 'unusable').length;
  if (result.shape === 'always-passed') return `Passes in all ${tried} releases tried, the oldest is ${label(result.since)}.${suffix}`;
  if (result.shape === 'started-passing') return `Failed in ${label(result.lastBad)}, passes in every release tried since ${label(result.since)}.${suffix}`;
  if (result.shape === 'stopped-passing') return `Passed up to ${label(result.lastGood)}, fails in every release tried since ${label(result.firstBad)}.${suffix}`;
  if (result.shape === 'never-passed') return `Failed in all ${tried} releases tried.${suffix}`;
  if (result.shape === 'mixed') return `The test passed in some releases and failed in others.${suffix}`;
  return `Not enough usable release outcomes to determine a history.${suffix}`;
}


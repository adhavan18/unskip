import { existsSync, readFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkQuotes, readAnswer } from './agents.js';
import { fixPrompt, forPerson } from './fixer.js';
import { git, gitOk } from './git.js';
import { sentence } from './history.js';
import { linkFolders } from './project.js';
import { commitMessage, dossierText, judgeText, pullRequestText } from './texts.js';
import { changes, freshWorktree } from './worktree.js';
import { enableOne, findSkips } from './scout.js';

const REVIVE = new Set(['passes', 'uses-expect']);
const short = (value, length = 6000) => String(value ?? '').slice(0, length);

// The work of the crew, one function per step of the workflow in crew.js.
// A step may be repeated after a crash, so each one starts from what is on disk.
export function createSteps({ project, target, log, cases, workDir, parts, dry = false }) {
  const howToRun = ({ file }) => (target.build && target.command
    ? `Build with \`${target.build.join(' ')}\`, then run this file with \`${target.command.join(' ')} ./${file}\`. The whole suite is run for you afterwards.` : undefined);
  const treeOf = (id) => path.join(workDir, 'wt', id);

  async function run({ id }) {
    const { skip } = cases.read(id);
    const result = await project.using(() => parts.runSkip({ root: project.runDir, skip, target, times: 3 }));
    const message = short(result.runs.find((item) => item.message)?.message);
    cases.save(id, {
      ran: result.verdict, verdict: result.verdict, message, seen: project.current().base,
      finished: false, reason: undefined, refusals: [], bugs: undefined, mode: undefined,
    });
    log.write({
      type: 'ran', id, file: skip.file, line: skip.line, title: skip.title,
      verdict: result.verdict, assertions: result.runs[0]?.assertions, runs: result.runs.length,
    });
    return { next: REVIVE.has(result.verdict) || result.verdict === 'fails' ? 'history' : 'finish' };
  }

  async function history({ id }) {
    const item = cases.read(id);
    if (parts.releases.length) {
      const found = await project.using(() => parts.history({
        skip: item.skip, root: project.runDir, target, releases: parts.releases, workDir: path.join(workDir, 'history'),
      }));
      const text = sentence(found);
      cases.save(id, { history: text });
      log.write({ type: 'history', id, shape: found.shape, sentence: text, since: found.since });
    }
    if (item.ran === 'fails') return { next: 'judge' };
    cases.save(id, { mode: 'revive' });
    return { next: 'make' };
  }

  async function brief({ id }) {
    const item = cases.read(id);
    const source = await readFile(path.join(project.readDir, item.skip.file), 'utf8');
    return { text: judgeText({ ...item, source }) };
  }

  function judgement(text) {
    try {
      const answer = readAnswer(String(text ?? ''), { type: 'object', required: ['verdict', 'why', 'quotes'] });
      return checkQuotes(answer, (file) => {
        const place = path.resolve(project.readDir, file);
        if (!place.startsWith(`${project.readDir}${path.sep}`)) throw new Error('outside the project');
        return readFileSync(place, 'utf8');
      });
    } catch (error) { return { verdict: 'unproven', why: `The answer could not be used: ${error.message}` }; }
  }

  async function weigh({ id, first, second }) {
    const [a, b] = [judgement(first), judgement(second)];
    const agreed = a.verdict === b.verdict;
    const unsure = [a, b].some((answer) => answer.verdict === 'unproven');
    const verdict = agreed ? a.verdict : unsure ? 'unproven' : 'contested';
    const why = agreed ? a.why : `Two readings. ${a.verdict}: ${a.why} ${b.verdict}: ${b.why}`;
    const mode = ['fix', 'setup'].includes(verdict) ? verdict : null;
    cases.save(id, { verdict, why, mode, reason: mode ? undefined : why });
    log.write({
      type: 'judged', id, verdict, why, quote: agreed ? a.quotes?.[0]?.text?.trim() : undefined,
      question: agreed ? a.question : 'Which reading is right?', answers: [a, b].map((answer) => `${answer.verdict}: ${short(answer.why, 400)}`), modelCalls: 2,
    });
    return { next: mode ? 'make' : 'finish' };
  }

  async function make({ id, attempt }) {
    const item = cases.read(id);
    const { skip, mode } = item;
    const dir = treeOf(id);
    const { base } = project.current();
    await freshWorktree({ repo: project.repo, dir, branch: `unskip/${id}`, base, within: path.join(workDir, 'wt') });
    await linkFolders({ from: project.repo, to: dir, folders: target.link });
    const patch = cases.patchFile(id);
    if (attempt === 1) await rm(patch, { force: true });
    else if (existsSync(patch)) await gitOk(dir, 'apply', '--3way', patch);
    const file = path.join(dir, skip.file);
    const text = await readFile(file, 'utf8');
    if (findSkips(text, skip.file).some((item) => item.id === skip.id)) await writeFile(file, enableOne(text, skip.file, skip.id));
    log.write({ type: 'fix-started', id, mode, attempt, by: mode === 'revive' ? 'code' : 'tirion' });
    if (mode !== 'revive') {
      const answer = await parts.fix({
        dir, id: `${id}-${attempt}`, caseId: id,
        prompt: fixPrompt({ mode, skip, output: item.message, judgement: item.why, refusals: item.refusals ?? [], how: howToRun(skip) }),
      });
      log.write({ type: 'fix-ended', id, attempt, status: answer.status, written: answer.usage?.output_tokens, ms: answer.ms, forPerson: forPerson(answer.finalText) });
    }
    await git(dir, 'add', '--all');
    await writeFile(patch, `${await git(dir, 'diff', '--cached', '--binary', base)}\n`);
    cases.save(id, { base });
    return { next: 'check' };
  }

  // The change is what is staged. Test runs leave files behind, and those must not count as part of it.
  async function tidy(dir) {
    await git(dir, 'checkout', '--quiet', '--', '.');
    await git(dir, 'clean', '--quiet', '-fd');
  }

  // Another crew may have merged while this change was being written. Judge it on top of the newest code,
  // or the other crew's work looks like a part of it.
  async function moveTo(id, base) {
    const dir = treeOf(id);
    await freshWorktree({ repo: project.repo, dir, branch: `unskip/${id}`, base, within: path.join(workDir, 'wt') });
    await linkFolders({ from: project.repo, to: dir, folders: target.link });
    if (!await gitOk(dir, 'apply', '--3way', '--index', cases.patchFile(id))) {
      await rm(cases.patchFile(id), { force: true }); // the next attempt starts from the newest code
      return false;
    }
    await writeFile(cases.patchFile(id), `${await git(dir, 'diff', '--cached', '--binary', base)}\n`);
    cases.save(id, { base });
    return true;
  }

  async function examine(id) {
    const { skip, mode } = cases.read(id);
    await tidy(treeOf(id));
    const { base, baseline } = project.current();
    if (cases.read(id).base !== base && !await moveTo(id, base)) {
      const reasons = ['The newest code changed the same lines.'];
      cases.save(id, { refusals: [...(cases.read(id).refusals ?? []), ...reasons], reason: reasons[0] });
      log.write({ type: 'refused', id, by: 'referee', reasons });
      return false;
    }
    const result = await parts.referee({ dir: treeOf(id), skip, target, mode, base, baseline });
    if (result.unsteady?.length) log.write({ type: 'unsteady', id, tests: result.unsteady });
    if (result.bugCheck) {
      const { tried, caught, onlyThisTest, suiteSize, scope, reach, example } = result.bugCheck;
      const bugs = { tried, caught, onlyThisTest, suiteSize, scope, reach, example };
      cases.save(id, { bugs });
      log.write({ type: 'bug-check', id, ...bugs });
    }
    if (!result.ok) {
      const reasons = result.reasons.map((reason) => short(reason, 1500));
      cases.save(id, { refusals: [...(cases.read(id).refusals ?? []), ...reasons], reason: reasons[0] });
      log.write({ type: 'refused', id, by: 'referee', reasons });
    }
    return result.ok;
  }

  async function check({ id, attempt }) {
    if (await examine(id)) { cases.save(id, { reason: undefined }); return { next: 'review' }; }
    // It passes without checking anything, and nobody here may change what it checks.
    if (cases.read(id).reason?.startsWith('The test itself: hollow')) { cases.save(id, { verdict: 'hollow' }); return { next: 'finish' }; }
    // Switching a test on is one word. When that was refused, trying again changes nothing.
    if (attempt < 3 && cases.read(id).mode !== 'revive') return { next: 'again' };
    cases.save(id, { verdict: 'unproven' });
    return { next: 'finish' };
  }

  async function dossier({ id }) {
    const item = cases.read(id);
    await tidy(treeOf(id)); // the reviewer sees the change, not what the test runs left behind
    const { diff } = await changes(treeOf(id), item.base);
    return { text: dossierText({ ...item, diff: short(diff, 12000) }) };
  }

  async function commit(id, message) {
    const dir = treeOf(id);
    if (!await gitOk(dir, 'diff', '--cached', '--quiet')) await git(dir, 'commit', '--quiet', '-m', message);
    return git(dir, 'rev-parse', 'HEAD');
  }

  async function accept({ id, answer, attempt }) {
    let review;
    try { review = readAnswer(String(answer ?? ''), { type: 'object', required: ['block', 'reasons'] }); }
    catch { review = { block: true, reasons: ['The reviewer gave no usable answer.'] }; }
    log.write({ type: 'reviewed', id, ok: !review.block, reasons: review.reasons, modelCalls: 1 });
    if (review.block) {
      log.write({ type: 'refused', id, by: 'reviewer', reasons: review.reasons });
      const { mode, refusals = [] } = cases.read(id);
      const reasons = review.reasons.map((reason) => `The reviewer said no: ${short(reason, 1500)}`);
      cases.save(id, { refusals: [...refusals, ...reasons], reason: reasons[0] ?? 'The reviewer said no.' });
      if (attempt < 3 && mode !== 'revive') return { next: 'again' };
      cases.save(id, { verdict: 'unproven' });
      return { next: 'finish' };
    }
    const sha = await commit(id, commitMessage(cases.read(id)));
    cases.save(id, { verdict: dry ? 'ready' : 'approved', reason: undefined, sha });
    return { next: dry ? 'finish' : 'merge' };
  }

  // Moves the change onto the newest code. Checks again only when the other changes could matter to it.
  async function catchUp(id) {
    const { base, skip } = cases.read(id);
    const newest = project.current().base;
    const dir = treeOf(id);
    if (base === newest) return true;
    await gitOk(dir, 'rebase', '--abort');
    await tidy(dir);
    if (!await gitOk(dir, 'rebase', newest)) {
      await gitOk(dir, 'rebase', '--abort');
      if (cases.read(id).mode !== 'revive') {
        cases.save(id, { reason: 'Another change of this night touched the same lines.' });
        return false;
      }
      // Two tests next to each other in one file: do the one word edit again on the newest code.
      await make({ id, attempt: 1 });
      if (!await examine(id)) return false;
      cases.save(id, { sha: await commit(id, commitMessage(cases.read(id))) });
      return true;
    }
    const matters = await project.productChanged(base, newest)
      || !await gitOk(dir, 'diff', '--quiet', base, newest, '--', skip.file);
    cases.save(id, { base: newest });
    if (matters && !await examine(id)) return false;
    cases.save(id, { sha: await git(dir, 'rev-parse', 'HEAD') });
    return true;
  }

  async function repair(id, { gate, conditions, issues }) {
    const { mode, skip, sha: refused, why } = cases.read(id);
    const failed = conditions.filter((condition) => condition.status === 'ERROR');
    const earlier = cases.read(id).refusals?.length ?? 0;
    for (const attempt of [1, 2, 3]) {
      log.write({ type: 'fix-started', id, mode: 'sonar', attempt, by: 'tirion' });
      const answer = await parts.fix({
        dir: treeOf(id), id: `${id}-sonar-${attempt}`, caseId: id,
        prompt: `${fixPrompt({ mode, skip, output: '', judgement: why, refusals: (cases.read(id).refusals ?? []).slice(earlier), how: howToRun(skip) })}\n\n`
          + `The change in this folder already works. SonarQube looked at it and answered ${gate}. Look at it with git diff ${cases.read(id).base}, `
          + 'repair exactly these findings and keep the behaviour. Duplicated lines mean that a block was copied: share it.\n'
          + short(JSON.stringify({ failed, issues }, null, 1)),
      });
      log.write({ type: 'fix-ended', id, attempt, status: answer.status, ms: answer.ms });
      await git(treeOf(id), 'add', '--all');
      if (!await examine(id)) continue;
      const sha = await commit(id, `sonarqube: ${skip.title}`);
      if (sha === refused) return null;
      cases.save(id, { sha, reason: undefined });
      return sha;
    }
    return null;
  }

  // The same files as a new commit, see merger.js.
  async function twin(id) {
    const dir = treeOf(id);
    const files = await git(dir, 'rev-parse', 'HEAD^{tree}');
    await git(dir, 'commit', '--quiet', '--amend', '--no-edit', '--reset-author');
    if (await git(dir, 'rev-parse', 'HEAD^{tree}') !== files) throw new Error('A twin commit must have the same files');
    const sha = await git(dir, 'rev-parse', 'HEAD');
    cases.save(id, { sha });
    return sha;
  }

  async function settle(id, { number, url, sha }) {
    log.write({ type: 'merged', id, number, url, sha, mode: cases.read(id).mode });
    cases.save(id, { merged: true, verdict: 'merged', reason: undefined });
    try { await project.refresh(); } catch (error) {
      // The merge stands. The next refresh starts from the same place and tries again.
      log.write({ type: 'error', id, step: 'refresh', message: short(error.message, 2000) });
    }
  }

  const merge = ({ id }) => parts.oneMerge(async () => {
    const { merged, sha } = cases.read(id);
    if (merged) return { next: 'finish' };
    // GitHub may have merged it just before we were stopped. Look before the change is moved.
    const landed = sha && await parts.findMerged?.({ repo: target.github, branch: `unskip/${id}`, sha });
    if (landed) { await settle(id, { ...landed, sha }); return { next: 'finish' }; }
    if (!await catchUp(id)) { cases.save(id, { verdict: 'unproven' }); return { next: 'finish' }; }
    const item = cases.read(id);
    const result = await parts.gateAndMerge({
      change: {
        dir: treeOf(id), branch: `unskip/${id}`, remote: target.remote, repo: target.github, base: target.base,
        projectKey: target.projectKey, sha: item.sha, title: commitMessage(item).split('\n')[0],
        body: pullRequestText({ ...item, target }),
        ...(target.scanNeedsPush ? { twin: () => twin(id) } : {}),
      },
      fixAgain: (finding) => repair(id, finding),
      recheck: async () => true, // the referee has seen this exact commit, see check, catchUp and repair
      log: (type, details) => {
        if (type !== 'merged') log.write({ type, id, ...details });
      },
    });
    if (result.merged) await settle(id, result);
    else cases.save(id, { verdict: 'unproven', reason: result.reason });
    return { next: 'finish' };
  });

  async function finish({ id }) {
    const { verdict, reason, finished } = cases.read(id);
    if (!finished) log.write({ type: 'finished', id, verdict, reason: reason ?? '' });
    cases.save(id, { finished: true });
    // The answer about the test stands, whether or not the cleaning works.
    await parts.cleanUp?.(treeOf(id)).catch((error) => log.write({ type: 'error', id, step: 'clean-up', message: short(error.message, 500) }));
    return { verdict };
  }

  return { run, history, brief, weigh, make, check, dossier, accept, merge, finish };
}

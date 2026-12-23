import { existsSync } from 'node:fs';
import { appendFile, lstat, mkdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { run } from './exec.js';
import { git, gitOk } from './git.js';
import { sandboxArgv } from './sandbox.js';
import { runSuite } from './suite.js';

const FETCH_LIMIT = 5 * 60 * 1000;

export async function linkFolders({ from, to, folders = [] }) {
  for (const folder of folders) {
    const place = path.join(to, folder);
    const there = await lstat(place).then(() => true, () => false);
    if (!there) await symlink(path.join(from, folder), place, 'dir');
  }
}

// A rule such as `node_modules/` does not cover a link, so git would list each linked folder as a change.
export async function hideLinks({ repo, folders = [] }) {
  const file = path.resolve(repo, await git(repo, 'rev-parse', '--git-path', 'info/exclude'));
  const text = await readFile(file, 'utf8').catch(() => '');
  const missing = folders.map((folder) => `/${folder}`).filter((rule) => !text.split('\n').includes(rule));
  if (!missing.length) return;
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
}

export async function build({ dir, target }) {
  const argv = sandboxArgv(target.build, { dir, env: target.env, path: target.path });
  const result = await run(argv, { cwd: dir, env: process.env, timeoutMs: target.timeoutMs });
  if (result.code !== 0 || result.timedOut) throw new Error(`Build failed: ${result.stderr || result.stdout}`);
}

function sharedLock() {
  let readers = 0;
  let writing = false;
  const queue = [];
  const next = () => {
    while (queue.length && !writing && (queue[0].kind === 'read' || readers === 0)) {
      const { kind, go } = queue.shift();
      if (kind === 'read') readers += 1; else writing = true;
      go();
    }
  };
  const enter = (kind) => new Promise((go) => { queue.push({ kind, go }); next(); });
  const leave = (kind) => { if (kind === 'read') readers -= 1; else writing = false; next(); };
  return (kind) => async (fn) => {
    await enter(kind);
    try { return await fn(); } finally { leave(kind); }
  };
}

// The project under repair. Two checkouts that no agent may change: `runDir` is built and
// used to run tests, `readDir` is what the judge and the reviewer may look at.
export function createProject({ repo, workDir, target, log, measure = runSuite, patiently = (step) => step() }) {
  const runDir = path.join(workDir, 'run');
  const readDir = path.join(workDir, 'read');
  const lock = sharedLock();
  const using = lock('read');
  let state = null;

  async function checkout(dir, commit) {
    if (existsSync(path.join(dir, '.git'))) await git(dir, 'checkout', '--quiet', '--force', '--detach', commit);
    else await git(repo, 'worktree', 'add', '--quiet', '--force', '--detach', dir, commit);
    await linkFolders({ from: repo, to: dir, folders: target.link });
  }

  async function productChanged(before, after) {
    if (!before) return true;
    return !await gitOk(repo, 'diff', '--quiet', before, after, '--', '.', `:(exclude)${target.testDir}`);
  }

  const refresh = () => lock('write')(async () => {
    await mkdir(workDir, { recursive: true });
    await hideLinks({ repo, folders: target.link });
    const fetched = await patiently(() => run(['git', 'fetch', '--quiet', target.remote, target.base], { cwd: repo, timeoutMs: FETCH_LIMIT }));
    if (fetched.code !== 0) log.write({ type: 'error', step: 'fetch', message: 'Could not reach the remote. Going on with the local copy.' });
    const commit = await git(repo, 'rev-parse', `refs/remotes/${target.remote}/${target.base}`);
    if (state?.base === commit) return state;
    const rebuild = await productChanged(state?.base, commit);
    await checkout(runDir, commit);
    await checkout(readDir, commit);
    if (rebuild) await build({ dir: runDir, target });
    const baseline = rebuild ? await measure({ root: runDir, target, coverage: true }) : state.baseline;
    state = { base: commit, baseline };
    log.write({ type: 'project', commit, rebuilt: rebuild, passing: baseline.passed.size, failing: baseline.failed.size });
    return state;
  });

  return { repo, runDir, readDir, using, refresh, current: () => state, productChanged };
}

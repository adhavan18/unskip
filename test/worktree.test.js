import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { freshWorktree, changes, removeWorktree } from '../src/worktree.js';
const run = promisify(execFile);
async function git(cwd, ...args) { return run('git', ['-C', cwd, ...args]); }

test('freshWorktree resets existing branch and removes untracked but keeps ignored files; changes includes committed and untracked', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-wt-'));
  const repo = path.join(root, 'repo'); const work = path.join(root, 'work'); const dir = path.join(work, 'branch');
  try {
    await mkdir(repo); await mkdir(work);
    await git(repo, 'init', '-b', 'main'); await git(repo, 'config', 'user.email', 'a@b.c'); await git(repo, 'config', 'user.name', 'Test');
    await writeFile(path.join(repo, '.gitignore'), 'node_modules/\n'); await writeFile(path.join(repo, 'file.js'), 'base\n');
    await git(repo, 'add', '.'); await git(repo, 'commit', '-m', 'base');
    const base = (await git(repo, 'rev-parse', 'HEAD')).stdout.trim();
    await freshWorktree({ repo, dir, branch: 'work-branch', base, within: work });
    await writeFile(path.join(dir, 'file.js'), 'changed\n');
    await writeFile(path.join(dir, 'loose.js'), 'loose\n');
    await mkdir(path.join(dir, 'node_modules')); await writeFile(path.join(dir, 'node_modules', 'keep'), 'yes');
    const result = await changes(dir, base);
    assert.deepEqual(result.files.map((x) => x.path), ['file.js', 'loose.js']);
    assert.match(result.diff, /changed/); assert.match(result.diff, /loose/);
    await git(dir, 'add', 'file.js'); await git(dir, 'commit', '-m', 'committed');
    assert.equal((await changes(dir, base)).files.find((x) => x.path === 'file.js').added, 1);
    await freshWorktree({ repo, dir, branch: 'work-branch', base, within: work });
    assert.equal(await readFile(path.join(dir, 'file.js'), 'utf8'), 'base\n');
    assert.equal(await readFile(path.join(dir, 'node_modules', 'keep'), 'utf8'), 'yes');
    await assert.rejects(freshWorktree({ repo, dir: path.join(root, 'outside'), branch: 'bad', base, within: work }), /inside/);
    await removeWorktree({ repo, dir }); await removeWorktree({ repo, dir });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('freshWorktree recovers a stale index lock', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unskip-lock-')); const repo = path.join(root, 'repo'); const work = path.join(root, 'work'); const dir = path.join(work, 'wt');
  try {
    await mkdir(repo); await mkdir(work); await git(repo, 'init', '-b', 'main'); await git(repo, 'config', 'user.email', 'a@b.c'); await git(repo, 'config', 'user.name', 'Test');
    await writeFile(path.join(repo, 'a'), 'a'); await git(repo, 'add', '.'); await git(repo, 'commit', '-m', 'base');
    const base = (await git(repo, 'rev-parse', 'HEAD')).stdout.trim(); await freshWorktree({ repo, dir, branch: 'wt', base, within: work });
    const other = path.join(work, 'other'); await freshWorktree({ repo, dir: other, branch: 'other', base, within: work });
    const otherGitDir = path.resolve(other, (await git(other, 'rev-parse', '--git-dir')).stdout.trim());
    await writeFile(path.join(otherGitDir, 'index.lock'), '');
    const gitDir = (await git(dir, 'rev-parse', '--git-dir')).stdout.trim();
    await writeFile(path.resolve(gitDir, 'index.lock'), '');
    const commonDir = path.resolve(repo, (await git(repo, 'rev-parse', '--git-common-dir')).stdout.trim());
    await writeFile(path.join(commonDir, 'index.lock'), '');
    await freshWorktree({ repo, dir, branch: 'wt', base, within: work });
    assert.equal(await readFile(path.join(dir, 'a'), 'utf8'), 'a');
    assert.equal(await readFile(path.join(otherGitDir, 'index.lock'), 'utf8'), '');
    await assert.rejects(readFile(path.join(commonDir, 'index.lock')), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

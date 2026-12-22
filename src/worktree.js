import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, rm, lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

const execFile = promisify(execFileCallback);

async function git(repo, args, options = {}) {
  return execFile('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
}

async function exists(file) {
  try { await lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function contained(within, dir) {
  const root = path.resolve(within);
  const target = path.resolve(dir);
  return target !== root && !path.relative(root, target).startsWith(`..${path.sep}`) && path.relative(root, target) !== '..' && !path.isAbsolute(path.relative(root, target));
}

export async function freshWorktree({ repo, dir, branch, base, within = path.join(repo, 'work') }) {
  if (!contained(within, dir)) throw new Error(`Worktree path must be inside ${within}`);
  const absoluteDir = path.resolve(dir);
  const listing = await git(repo, ['worktree', 'list', '--porcelain']);
  const alreadyRegistered = listing.stdout.includes(`worktree ${absoluteDir}\n`);
  const gitDir = (await git(repo, ['rev-parse', '--git-common-dir'])).stdout.trim();
  const commonDir = path.resolve(repo, gitDir);
  await rm(path.join(commonDir, 'index.lock'), { force: true });
  if (alreadyRegistered) {
    const ownGitDir = path.resolve(absoluteDir, (await git(absoluteDir, ['rev-parse', '--git-dir'])).stdout.trim());
    if (ownGitDir !== commonDir) await rm(path.join(ownGitDir, 'index.lock'), { force: true });
  }
  await git(repo, ['worktree', 'prune']);
  if (alreadyRegistered) {
    await git(absoluteDir, ['checkout', '--force', '-B', branch, base]);
  } else {
    await rm(absoluteDir, { recursive: true, force: true });
    await git(repo, ['branch', '-f', branch, base]);
    await git(repo, ['worktree', 'add', '--force', '-B', branch, absoluteDir, base]);
  }
  await git(absoluteDir, ['reset', '--hard', base]);
  await git(absoluteDir, ['clean', '-fd']);
  return absoluteDir;
}

export async function changes(dir, base) {
  const statusText = (await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).stdout;
  const records = statusText.split('\0').filter(Boolean);
  const byPath = new Map();
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const code = record.slice(0, 2).trim() || '??';
    let file = record.slice(3);
    if (code.includes('R') || code.includes('C')) { i += 1; file = records[i] ?? file; }
    byPath.set(file, code);
  }
  const committedPaths = (await git(dir, ['diff', '--name-only', '-z', base, '--'])).stdout.split('\0').filter(Boolean);
  for (const file of committedPaths) if (!byPath.has(file)) byPath.set(file, 'M');
  const files = [];
  for (const [file, status] of byPath) {
    let patch;
    try {
      patch = (await git(dir, ['diff', '--no-ext-diff', '--unified=0', base, '--', file])).stdout;
    } catch { patch = ''; }
    if (status === '??') {
      const text = await readFile(path.join(dir, file), 'utf8').catch(() => '');
      patch = `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n` + text.split('\n').filter((line, index, all) => index < all.length - 1 || line).map((line) => `+${line}\n`).join('');
    }
    let added = 0;
    let removed = 0;
    for (const line of patch.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
      if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
    }
    files.push({ path: file, status, added, removed });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const tracked = (await git(dir, ['diff', '--no-ext-diff', base, '--'])).stdout;
  const untracked = [];
  for (const file of files.filter((item) => item.status === '??')) {
    const text = await readFile(path.join(dir, file.path), 'utf8').catch(() => '');
    untracked.push(`diff --git a/${file.path} b/${file.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${file.path}\n${text.split('\n').filter((line, index, all) => index < all.length - 1 || line).map((line) => `+${line}\n`).join('')}`);
  }
  return { files, diff: tracked + untracked.join('') };
}

export async function removeWorktree({ repo, dir }) {
  const absoluteDir = path.resolve(dir);
  await git(repo, ['worktree', 'remove', '--force', absoluteDir]).catch(() => {});
  await rm(absoluteDir, { recursive: true, force: true });
  await git(repo, ['worktree', 'prune']).catch(() => {});
}

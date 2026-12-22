import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function git(dir, ...args) {
  return (await exec('git', ['-C', dir, ...args], { encoding: 'utf8' })).stdout.trim();
}

export async function tinyProject({ files = {}, tests = ['test/one.js'], name = 'tiny' } = {}) {
  const base = path.join(root, 'work', `test-${randomBytes(8).toString('hex')}`);
  const repo = path.join(base, 'repo');
  const remotePath = path.join(base, 'remote.git');
  await mkdir(repo, { recursive: true });
  try {
    await exec('git', ['init', '--bare', '--quiet', remotePath]);
    await exec('git', ['init', '--quiet', '-b', 'main', repo]);
    await git(repo, 'config', 'user.name', 'Tiny test');
    await git(repo, 'config', 'user.email', 'tiny@example.invalid');
    await git(repo, 'remote', 'add', 'origin', remotePath);
    const defaults = Object.fromEntries(tests.map((file, i) => [file, `test.skip('case-${i + 1}', () => { assert.equal(1, 1); });\n`]));
    for (const [file, text] of Object.entries({ ...defaults, ...files })) {
      const destination = path.join(repo, file);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, text);
    }
    await git(repo, 'add', '.');
    await git(repo, 'commit', '--quiet', '-m', 'initial');
    await git(repo, 'push', '--quiet', '-u', 'origin', 'main');
    const target = {
      name, repo, base: 'main', remote: 'origin', github: 'local/tiny', projectKey: 'local_tiny',
      testDir: 'test', build: ['true'], builtFile: 'dist/index.js', command: ['true'], suite: ['test/*.js'],
      path: '', env: {}, timeoutMs: 2000, protectedPaths: [], link: [],
    };
    return {
      root: base, repo, target,
      async cleanup() { await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); },
      async source(file) { return git(repo, 'show', `refs/remotes/origin/main:${file}`); },
      async set(file, text) { const destination = path.join(repo, file); await mkdir(path.dirname(destination), { recursive: true }); await writeFile(destination, text); },
      async commit(message = 'change') { await git(repo, 'add', '.'); await git(repo, 'commit', '--quiet', '-m', message); await git(repo, 'push', '--quiet', 'origin', 'main'); },
    };
  } catch (error) {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    throw error;
  }
}

export function plainTest(title, skip = true) {
  return `test${skip ? '.skip' : ''}('${title}', () => { assert.equal(1, 1); });\n`;
}

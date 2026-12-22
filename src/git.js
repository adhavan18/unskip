import { run } from './exec.js';

export async function git(dir, ...args) {
  const result = await run(['git', ...args], { cwd: dir, maxOutput: 32 * 1024 * 1024 });
  if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${(result.stderr || result.stdout).trim()}`);
  return result.stdout.trim();
}

export async function gitOk(dir, ...args) {
  return (await run(['git', ...args], { cwd: dir })).code === 0;
}

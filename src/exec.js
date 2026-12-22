import { spawn } from 'node:child_process';

function trimmed(buffer, maxOutput) {
  if (buffer.length <= maxOutput) return buffer.toString();
  const marker = Buffer.from('\n...[output truncated]...\n');
  const available = Math.max(0, maxOutput - marker.length);
  const first = Math.ceil(available / 2);
  const last = Math.floor(available / 2);
  return Buffer.concat([buffer.subarray(0, first), marker, buffer.subarray(buffer.length - last)]).toString();
}

export function run(argv, { cwd, env = process.env, timeoutMs = 0, maxOutput = 1024 * 1024 } = {}) {
  if (!Array.isArray(argv) || argv.length === 0 || argv.some((part) => typeof part !== 'string')) {
    return Promise.reject(new TypeError('argv must be a non-empty array of strings'));
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }
    const streams = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let timedOut = false;
    let settled = false;
    let spawnError;
    const collect = (name) => (chunk) => {
      streams[name].push(chunk);
      sizes[name] += chunk.length;
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    child.once('error', (error) => { spawnError = error; });
    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }, timeoutMs) : null;
    child.once('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (spawnError) { reject(spawnError); return; }
      resolve({ code, signal, timedOut, stdout: trimmed(Buffer.concat(streams.stdout), maxOutput), stderr: trimmed(Buffer.concat(streams.stderr), maxOutput), ms: Date.now() - started });
    });
  });
}

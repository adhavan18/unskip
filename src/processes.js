import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function startTime(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch { return null; }
}

export const identity = (pid) => ({ pid, start: startTime(pid) });
export const isAlive = (saved) => Boolean(saved?.start) && startTime(saved.pid) === saved.start;

// Remembers the process groups we start, so that the next run can stop the ones a crash left behind.
// The start time guards against killing a stranger that was given the same number.
export function openProcesses(dir) {
  mkdirSync(dir, { recursive: true });
  const file = (pid) => path.join(dir, `${pid}.json`);
  return {
    add(pid) { writeFileSync(file(pid), JSON.stringify(identity(pid))); },
    remove(pid) { rmSync(file(pid), { force: true }); },
    stopAll() {
      let stopped = 0;
      for (const name of readdirSync(dir)) {
        let saved = null;
        try { saved = JSON.parse(readFileSync(path.join(dir, name), 'utf8')); } catch { /* half written */ }
        if (saved && isAlive(saved)) {
          try { process.kill(-saved.pid, 'SIGKILL'); stopped += 1; } catch { /* ended meanwhile */ }
        }
        rmSync(path.join(dir, name), { force: true });
      }
      return stopped;
    },
  };
}

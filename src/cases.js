import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// One small file per skipped test. Omega's checkpoints say which step comes next,
// the case file holds what the steps found out. Writes replace the whole file, so a
// crash leaves either the old or the new version.
export function openCases(dir) {
  mkdirSync(dir, { recursive: true });
  const file = (id) => path.join(dir, `${id}.json`);
  const read = (id) => {
    try { return JSON.parse(readFileSync(file(id), 'utf8')); } catch (error) {
      if (error.code === 'ENOENT') return { id };
      throw error;
    }
  };
  const save = (id, fields) => {
    const next = { ...read(id), ...fields };
    writeFileSync(`${file(id)}.tmp`, JSON.stringify(next, null, 1));
    renameSync(`${file(id)}.tmp`, file(id));
    return next;
  };
  return { read, save, patchFile: (id) => path.join(dir, `${id}.patch`) };
}

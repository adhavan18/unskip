import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from './git.js';

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

// Verdicts of earlier nights. One is used again only while the test file and the product are the same.
export function createLedger({ file, project, target }) {
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const products = new Map();

  async function fingerprint(skip) {
    const { base } = project.current();
    if (!products.has(base)) {
      const tree = await git(project.repo, 'ls-tree', base);
      products.set(base, tree.split('\n').filter((line) => line.split('\t')[1] !== target.testDir).join('\n'));
    }
    return hash(products.get(base) + readFileSync(path.join(project.runDir, skip.file), 'utf8'));
  }

  return {
    async known(skip) {
      const entry = all[skip.id];
      return entry && entry.fingerprint === await fingerprint(skip) ? entry.verdict : null;
    },
    async add(skip, verdict) {
      if (['merged', 'ready', 'unproven'].includes(verdict)) delete all[skip.id];
      else all[skip.id] = { verdict, fingerprint: await fingerprint(skip) };
      writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 1));
      renameSync(`${file}.tmp`, file);
    },
  };
}

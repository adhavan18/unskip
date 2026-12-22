import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { run } from './exec.js';

const marker = '.unskip-release.json';

function compareVersion(a, b) {
  const parse = (value) => value.replace(/^v/, '').split(/[.+-]/).map((part) => /^\d+$/.test(part) ? Number(part) : part);
  const left = parse(a); const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] ?? 0; const y = right[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    if (typeof x === 'number') return 1;
    if (typeof y === 'number') return -1;
    return String(x).localeCompare(String(y));
  }
  return 0;
}

function stable(version) { return !version.includes('-'); }

function evenlyByDate(items, count, pkg) {
  if (items.length <= count) return items;
  if (count <= 1) return [items.at(-1)];
  const dates = items.map((version) => Date.parse(pkg.time[version]));
  const first = dates[0]; const last = dates.at(-1);
  const selected = [items[0]];
  for (let i = 1; i < count - 1; i += 1) {
    const target = first + (last - first) * i / (count - 1);
    let best = i;
    for (let j = i + 1; j < items.length - (count - i - 1); j += 1) {
      if (Math.abs(dates[j] - target) < Math.abs(dates[best] - target)) best = j;
    }
    selected.push(items[best]);
  }
  selected.push(items.at(-1));
  return selected;
}

function highestOnPublishDate(versions, pkg) {
  let highest = null;
  return versions
    .filter((version) => Number.isFinite(Date.parse(pkg.time?.[version])))
    .sort((a, b) => Date.parse(pkg.time[a]) - Date.parse(pkg.time[b]))
    .filter((version) => {
      if (highest !== null && compareVersion(version, highest) <= 0) return false;
      highest = version;
      return true;
    });
}

async function get(fetcher, url) {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`Fetch failed (${response.status}): ${url}`);
  return response;
}

function validMarker(markerData, version, files) {
  return markerData.version === version && files.every((file) => markerData.files.includes(file));
}

async function installRelease(pkg, version, meta, files, cacheDir, fetcher) {
  const dir = path.join(cacheDir, version);
  try {
    const saved = JSON.parse(await readFile(path.join(dir, marker), 'utf8'));
    if (validMarker(saved, version, files)) {
      await Promise.all(files.map((file) => access(path.join(dir, file))));
      return { version, date: pkg.time?.[version] ?? null, dir };
    }
  } catch {}
  await rm(dir, { recursive: true, force: true });
  const response = await get(fetcher, meta.dist.tarball);
  const archive = Buffer.from(await response.arrayBuffer());
  const [algorithm, expected] = (meta.dist.integrity ?? '').split('-', 2);
  if (!algorithm || !expected || createHash(algorithm).update(archive).digest('base64') !== expected) throw new Error(`Integrity check failed for ${version}`);
  await mkdir(dir, { recursive: true });
  const temp = path.join(cacheDir, `.unskip-${version}.tgz`);
  try {
    await writeFile(temp, archive);
    const listing = await run(['tar', '-tzf', temp], { cwd: cacheDir });
    if (listing.code !== 0) throw new Error(`Could not list tarball for ${version}: ${listing.stderr}`);
    const available = new Set(listing.stdout.trim().split('\n').map((name) => name.replace(/^package\//, '').replace(/\/$/, '')));
    if (!files.every((file) => available.has(file))) { await rm(dir, { recursive: true, force: true }); return null; }
    const args = ['tar', '-xzf', temp, '-C', dir, '--strip-components=1', '--no-same-owner', '--no-same-permissions'];
    args.push('--', ...files.map((file) => `package/${file}`));
    const extracted = await run(args, { cwd: cacheDir });
    if (extracted.code !== 0) throw new Error(`Could not extract tarball for ${version}: ${extracted.stderr}`);
    await writeFile(path.join(dir, marker), JSON.stringify({ version, files }));
    return { version, date: pkg.time?.[version] ?? null, dir };
  } finally { await rm(temp, { force: true }); }
}

export async function prepareReleases({ target, cacheDir, count = 8, fetch = globalThis.fetch } = {}) {
  if (!target?.releases?.npm || !Array.isArray(target.releases.files)) throw new TypeError('target.releases must provide npm and files');
  const fetcher = fetch;
  const response = await get(fetcher, `https://registry.npmjs.org/${encodeURIComponent(target.releases.npm)}`);
  const pkg = await response.json();
  await mkdir(cacheDir, { recursive: true });
  const versions = highestOnPublishDate(Object.keys(pkg.versions).filter(stable), pkg);
  if (!Number.isInteger(count) || count < 1) throw new RangeError('count must be a positive integer');
  const selected = evenlyByDate(versions, count, pkg);
  const attempted = new Set();
  const usable = [];
  let neighbours = 0;
  for (const chosen of selected) {
    let index = versions.indexOf(chosen);
    let release = null;
    while (index >= 0 && index < versions.length && !attempted.has(versions[index])) {
      const version = versions[index];
      attempted.add(version);
      try { release = await installRelease(pkg, version, pkg.versions[version], target.releases.files, cacheDir, fetcher); }
      catch { release = null; }
      if (release) break;
      if (neighbours >= 3) break;
      neighbours += 1;
      index += 1;
    }
    if (release) usable.push(release);
  }
  return usable.sort((a, b) => compareVersion(a.version, b.version));
}

export { compareVersion };

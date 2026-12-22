import { readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fields = ['name', 'repo', 'base', 'remote', 'github', 'projectKey', 'testDir', 'build', 'builtFile', 'command', 'suite', 'path', 'env', 'timeoutMs', 'protectedPaths', 'generated', 'link', 'releases', 'scanNeedsPush'];
const strings = fields.filter((field) => !['build', 'command', 'suite', 'env', 'timeoutMs', 'protectedPaths', 'generated', 'link', 'releases', 'scanNeedsPush'].includes(field));

function expand(value) {
  return value === '~' ? os.homedir() : value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
}

export function validateTarget(value, projectRoot = null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('target must be a JSON object');
  const errors = [];
  const optional = new Set(['generated', 'link', 'releases', 'scanNeedsPush']);
  for (const field of fields) if (!optional.has(field) && !Object.hasOwn(value, field)) errors.push(`${field} is required`);
  for (const field of Object.keys(value)) if (!fields.includes(field)) errors.push(`${field} is not a recognized field`);
  for (const field of strings) if (typeof value[field] !== 'string' || !value[field].trim()) errors.push(`${field} must be a non-empty string`);
  for (const field of ['build', 'command', 'suite']) {
    if (!Array.isArray(value[field]) || value[field].length === 0 || value[field].some((entry) => typeof entry !== 'string' || !entry.trim())) errors.push(`${field} must be a non-empty array of non-empty strings`);
  }
  if (!Number.isSafeInteger(value.timeoutMs) || value.timeoutMs <= 0) errors.push('timeoutMs must be a positive safe integer');
  if (!value.env || typeof value.env !== 'object' || Array.isArray(value.env)) errors.push('env must be an object of string values');
  else for (const [key, entry] of Object.entries(value.env)) if (!key || typeof entry !== 'string') errors.push(`env.${key} must be a string`);
  if (!Array.isArray(value.protectedPaths) || value.protectedPaths.some((entry) => typeof entry !== 'string' || !entry.trim())) errors.push('protectedPaths must be an array of non-empty strings');
  for (const field of ['generated', 'link']) if (value[field] !== undefined && (!Array.isArray(value[field]) || value[field].some((entry) => typeof entry !== 'string' || !entry.trim()))) errors.push(`${field} must be an array of non-empty strings`);
  if (value.releases !== undefined && (!value.releases || typeof value.releases.npm !== 'string' || !Array.isArray(value.releases.files))) errors.push('releases must provide npm and files');
  if (errors.length) throw new TypeError(`Invalid target: ${errors.join('; ')}`);
  const absolute = (item) => {
    const expanded = expand(item);
    return projectRoot && !path.isAbsolute(expanded) && item !== '~' && !item.startsWith('~/') ? path.resolve(projectRoot, expanded) : expanded;
  };
  return { ...value, repo: absolute(value.repo), path: absolute(value.path), env: { ...value.env }, build: [...value.build], command: [...value.command], suite: [...value.suite], protectedPaths: [...value.protectedPaths], generated: [...(value.generated ?? [])], link: [...(value.link ?? [])], ...(value.releases ? { releases: { ...value.releases, files: [...value.releases.files] } } : {}) };
}

export async function readTarget(input, targetsDir = fileURLToPath(new URL('../targets/', import.meta.url))) {
  const fromUrl = input instanceof URL;
  if (fromUrl) input = fileURLToPath(input);
  if (typeof input !== 'string' || !input) throw new TypeError('Target must be a name or targets/<name>.json');
  const legacyPath = input.startsWith('targets/') && input.endsWith('.json')
    ? input.slice('targets/'.length, -'.json'.length)
    : fromUrl && path.dirname(path.resolve(input)) === path.resolve(targetsDir) ? path.basename(input, '.json') : null;
  const name = legacyPath ?? (input.endsWith('.json') ? null : input);
  if (!name || !/^[A-Za-z0-9][\w-]{0,40}$/.test(name)) throw new TypeError('Target must be a name or targets/<name>.json');
  const entries = await readdir(targetsDir);
  const filename = `${name}.json`;
  if (!entries.includes(filename)) throw new Error(`Unknown target ${name}. Known targets: ${entries.filter((entry) => entry.endsWith('.json')).map((entry) => entry.slice(0, -5)).sort().join(', ')}`);
  const file = path.join(targetsDir, filename);
  let value;
  try { value = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { throw new Error(`Could not read target ${name}: ${error.message}`, { cause: error }); }
  const projectRoot = path.dirname(path.resolve(targetsDir));
  try { return validateTarget(value, projectRoot); }
  catch (error) { throw new TypeError(`Invalid target ${name}: ${error.message}`, { cause: error }); }
}

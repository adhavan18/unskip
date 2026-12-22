import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const fields = ['name', 'repo', 'base', 'remote', 'github', 'projectKey', 'testDir', 'build', 'builtFile', 'command', 'suite', 'path', 'env', 'timeoutMs', 'protectedPaths'];
const strings = fields.filter((field) => !['build', 'command', 'suite', 'env', 'timeoutMs', 'protectedPaths'].includes(field));

function expand(value) {
  return value === '~' ? os.homedir() : value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
}

export function validateTarget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('target must be a JSON object');
  const errors = [];
  for (const field of fields) if (!Object.hasOwn(value, field)) errors.push(`${field} is required`);
  for (const field of Object.keys(value)) if (!fields.includes(field)) errors.push(`${field} is not a recognized field`);
  for (const field of strings) if (typeof value[field] !== 'string' || !value[field].trim()) errors.push(`${field} must be a non-empty string`);
  for (const field of ['build', 'command', 'suite']) {
    if (!Array.isArray(value[field]) || value[field].length === 0 || value[field].some((entry) => typeof entry !== 'string' || !entry.trim())) errors.push(`${field} must be a non-empty array of non-empty strings`);
  }
  if (!Number.isSafeInteger(value.timeoutMs) || value.timeoutMs <= 0) errors.push('timeoutMs must be a positive safe integer');
  if (!value.env || typeof value.env !== 'object' || Array.isArray(value.env)) errors.push('env must be an object of string values');
  else for (const [key, entry] of Object.entries(value.env)) if (!key || typeof entry !== 'string') errors.push(`env.${key} must be a string`);
  if (!Array.isArray(value.protectedPaths) || value.protectedPaths.some((entry) => typeof entry !== 'string' || !entry.trim())) errors.push('protectedPaths must be an array of non-empty strings');
  if (errors.length) throw new TypeError(`Invalid target: ${errors.join('; ')}`);
  return { ...value, repo: expand(value.repo), path: expand(value.path), env: { ...value.env }, build: [...value.build], command: [...value.command], suite: [...value.suite], protectedPaths: [...value.protectedPaths] };
}

export async function readTarget(file) {
  let value;
  try { value = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { throw new Error(`Could not read target ${file}: ${error.message}`, { cause: error }); }
  try { return validateTarget(value); }
  catch (error) { throw new TypeError(`Invalid target ${file}: ${error.message}`, { cause: error }); }
}

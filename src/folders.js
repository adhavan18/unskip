import path from 'node:path';

// The only way to a folder of a night. A name can not lead out of the parent folder.
export function safeNightPath(base, name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][\w-]{0,40}$/.test(name)) throw new Error('Night must match /^[A-Za-z0-9][\\w-]{0,40}$/');
  const resolvedBase = path.resolve(base);
  const resolved = path.resolve(resolvedBase, name);
  if (!resolved.startsWith(`${resolvedBase}${path.sep}`)) throw new Error('Night folder must stay inside its parent directory');
  return resolved;
}

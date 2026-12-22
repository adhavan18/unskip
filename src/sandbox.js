import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Sign-ins and keys. The code of a project under test has no business there.
const PRIVATE = ['.ssh', '.config', '.aws', '.omega', '.claude', '.tirion', '.local/share/Tirion'];
const PRIVATE_FILES = ['.claude.json', '.git-credentials', '.netrc', '.npmrc'];

function hidePrivate(home) {
  const there = (names) => names.map((name) => path.join(home, name)).filter((place) => existsSync(place));
  return [
    ...['/mnt', ...there(PRIVATE)].flatMap((place) => ['--tmpfs', place]),
    ...there(PRIVATE_FILES).flatMap((file) => ['--ro-bind', '/dev/null', file]),
  ];
}

export function sandboxArgv(argv, { dir, network = false, binds = [], env = {}, path: pathPrefix, home = os.homedir() } = {}) {
  const root = path.resolve(dir);
  const pathValue = [pathPrefix, process.env.PATH].filter(Boolean).join(path.delimiter);
  const args = ['bwrap', '--die-with-parent', '--new-session', '--unshare-pid', '--ro-bind', '/', '/', ...hidePrivate(home), '--bind', root, root, '--tmpfs', '/tmp', '--clearenv', '--setenv', 'PATH', pathValue, '--setenv', 'LANG', process.env.LANG ?? 'C', '--setenv', 'HOME', '/tmp'];
  for (const [key, value] of Object.entries(env)) args.push('--setenv', key, String(value));
  if (!network) args.push('--unshare-net');
  for (const bind of binds) {
    const target = path.resolve(bind.path);
    args.push(bind.write ? '--bind' : '--ro-bind', target, target);
  }
  args.push('--', ...argv);
  return args;
}

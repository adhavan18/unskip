import path from 'node:path';

export function sandboxArgv(argv, { dir, network = false, binds = [], env = {}, path: pathPrefix } = {}) {
  const root = path.resolve(dir);
  const pathValue = [pathPrefix, process.env.PATH].filter(Boolean).join(path.delimiter);
  const args = ['bwrap', '--die-with-parent', '--new-session', '--unshare-pid', '--ro-bind', '/', '/', '--bind', root, root, '--tmpfs', '/tmp', '--clearenv', '--setenv', 'PATH', pathValue, '--setenv', 'LANG', process.env.LANG ?? 'C', '--setenv', 'HOME', '/tmp'];
  for (const [key, value] of Object.entries(env)) args.push('--setenv', key, String(value));
  if (!network) args.push('--unshare-net');
  for (const bind of binds) {
    const target = path.resolve(bind.path);
    args.push(bind.write ? '--bind' : '--ro-bind', target, target);
  }
  args.push('--', ...argv);
  return args;
}

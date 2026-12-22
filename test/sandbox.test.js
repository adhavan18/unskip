import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sandboxArgv } from '../src/sandbox.js';

test('sandboxArgv creates a read-only root with scoped writes and isolated process/network', () => {
  const dir = path.resolve('/tmp/fixture');
  const argv = sandboxArgv(['node', 'test.js'], { dir, binds: [{ path: '/tmp/out', write: true }, { path: '/tmp/in', write: false }] });
  assert.equal(argv[0], 'bwrap');
  assert.ok(argv.includes('--ro-bind') && argv.includes('/'));
  assert.ok(argv.includes('--bind') && argv.includes(dir));
  assert.ok(argv.includes('--tmpfs') && argv.includes('/tmp'));
  assert.ok(argv.includes('--unshare-pid') && argv.includes('--die-with-parent') && argv.includes('--unshare-net'));
  assert.ok(argv.includes('/tmp/out'));
  assert.ok(argv.includes('--ro-bind'));
});

test('sandboxArgv forwards target environment and PATH and applies writable binds after private tmp', () => {
  const dir = path.resolve('/tmp/fixture');
  const temp = '/tmp/fixture-temp';
  const preload = '/workspace/preload.cjs';
  const argv = sandboxArgv(['bun', 'test.js'], { dir, path: '/target/bin', env: { UNSKIP_FILE: '/tmp/file.js', TARGET_FLAG: 'yes' }, binds: [{ path: temp, write: true }, { path: preload }] });
  const tmpIndex = argv.indexOf('--tmpfs');
  const tempBindIndex = argv.indexOf(temp);
  assert.ok(argv.indexOf('--setenv', argv.indexOf('HOME')) > -1);
  assert.ok(argv.includes('/target/bin' + path.delimiter + (process.env.PATH ?? '')));
  assert.ok(argv.includes('UNSKIP_FILE') && argv.includes('/tmp/file.js'));
  assert.ok(argv.includes('TARGET_FLAG') && argv.includes('yes'));
  assert.ok(tempBindIndex > tmpIndex);
  assert.ok(argv.includes(preload));
});

test('code under test cannot read sign-ins and keys', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'unskip-home-'));
  try {
    await mkdir(path.join(home, '.claude'));
    await writeFile(path.join(home, '.claude.json'), '{}');
    const argv = sandboxArgv(['true'], { dir: '/work', home }).join(' ');
    assert.ok(argv.includes(`--tmpfs ${home}/.claude `));
    assert.ok(argv.includes(`--ro-bind /dev/null ${home}/.claude.json`));
    assert.ok(!argv.includes('.aws'));
  } finally { await rm(home, { recursive: true, force: true }); }
});

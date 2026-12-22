// `install-service` writes a systemd unit anyone in the session can print with
// `systemctl cat`. It must start mikampus and must not carry the agent token.
// systemctl is a stub: the test never touches the real user session.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'linux') {
  console.log('(omitido) la unidad de systemd solo existe en Linux');
  process.exit(0);
}

const home = await mkdtemp(path.join(tmpdir(), 'mikampus-service-'));
try {
  const bin = path.join(home, 'bin');
  await mkdir(bin);
  await writeFile(path.join(bin, 'systemctl'), `#!/bin/sh\necho "$@" >> "${home}/systemctl.log"\n`);
  await chmod(path.join(bin, 'systemctl'), 0o755);
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, 'config'),
    MIKAMPUS_DATA_DIR: path.join(home, 'data'),
    MIKAMPUS_KEYCHAIN: 'off',
    PATH: `${bin}:${process.env.PATH}`,
  };
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'src/launcher.js'), ...args], { env, encoding: 'utf8' });

  const installed = run('install-service');
  assert.equal(installed.status, 0, installed.stderr);
  const unit = await readFile(path.join(home, 'config/systemd/user/mikampus.service'), 'utf8');
  assert.match(unit, /^ExecStart=.*launcher\.js$/m);
  assert.match(unit, /^WorkingDirectory=/m);
  assert.doesNotMatch(unit, /TOKEN|PASSWORD/i, 'the unit must not carry a secret');
  assert.match(await readFile(path.join(home, 'systemctl.log'), 'utf8'), /enable --now mikampus\.service/);

  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /install-service/);
  assert.equal(run('no-existe').status, 1, 'an unknown command is an error, never a start');

  console.log('✓ servicio: la unidad arranca mikampus y no lleva el token');
} finally {
  await rm(home, { recursive: true, force: true });
}

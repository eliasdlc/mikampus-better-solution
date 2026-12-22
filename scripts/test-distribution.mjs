import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const name = `mikampus-v${pkg.version}-linux-x64`;
const release = path.join(root, 'release');
const archive = path.join(release, `${name}.tar.gz`);
function run(command, args, { input, ...options } = {}) { return new Promise((resolve, reject) => { const child = spawn(command, args, { stdio: 'pipe', ...options }); let output = ''; child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; }); child.once('error', reject); if (input) child.stdin.end(input); else child.stdin.end(); child.once('exit', (code) => code === 0 ? resolve(output) : reject(new Error(`${command} termin\u00f3 con ${code}: ${output}`))); }); }

if (!fs.existsSync(archive)) await run(process.execPath, [path.join(root, 'scripts', 'build-distribution.mjs')], { cwd: root });
const list = await run('tar', ['-tzf', archive]);
for (const file of ['install.sh', 'uninstall.sh', 'payload/node', 'payload/app/launcher.js', 'SBOM.json', 'provenance.json', 'THIRD_PARTY_NOTICES']) assert.match(list, new RegExp(`${name}/${file.replace('.', '\\.')}`), `incluye ${file}`);
assert.ok(fs.existsSync(path.join(release, 'SHA256SUMS')), 'publica SHA256SUMS');
assert.match(await readFile(path.join(release, 'SHA256SUMS'), 'utf8'), new RegExp(`${name}\\.tar\\.gz`), 'el checksum cubre el archivo instalable');
const home = await mkdtemp(path.join(tmpdir(), 'mikampus-dist-home-'));
const extract = await mkdtemp(path.join(tmpdir(), 'mikampus-dist-extract-'));
try {
  await run('tar', ['-xzf', archive, '-C', extract]);
  // Nothing of the person running this may reach the installer: once it removed
  // the real service. XDG_* and MIKAMPUS_* go, and `systemctl` is a fake one.
  const fake = path.join(home, 'fake');
  const calls = path.join(home, 'systemctl.log');
  fs.mkdirSync(fake);
  fs.writeFileSync(path.join(fake, 'systemctl'), `#!/bin/sh\necho "$@" >> "${calls}"\n`, { mode: 0o755 });
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(XDG_|MIKAMPUS_|DBUS_)/.test(key)));
  const base = { ...clean, HOME: home, PATH: `${fake}:${process.env.PATH}`, MIKAMPUS_KEYCHAIN: 'off' };
  const env = { ...base, XDG_DATA_HOME: path.join(home, 'data'), MIKAMPUS_INSTALL_ROOT: path.join(home, 'app'), MIKAMPUS_BIN_DIR: path.join(home, 'bin') };
  await run('sh', [path.join(extract, name, 'install.sh'), '--no-service'], { env });
  const binary = path.join(home, 'bin', 'mikampus');
  assert.ok(fs.existsSync(binary), 'instala el launcher de usuario');
  const version = await run(binary, ['version'], { env });
  assert.match(version, new RegExp(pkg.version), 'el launcher ejecuta el core instalado');
  const started = await run(binary, ['start'], { env: { ...env, PORT: '47194', MIKAMPUS_SILENT: '1' } });
  assert.match(started, /iniciado/, 'el core instalado inicia su agente');
  const status = await run(binary, ['status'], { env: { ...env, PORT: '47194', MIKAMPUS_SILENT: '1' } });
  assert.match(status, /"running": true/, 'el agente instalado responde por healthcheck');
  await run(binary, ['stop'], { env: { ...env, PORT: '47194', MIKAMPUS_SILENT: '1' } });
  const sentinel = path.join(home, 'data', 'preserve-me');
  fs.writeFileSync(sentinel, 'datos locales');
  await run('sh', [path.join(extract, name, 'install.sh'), '--no-service'], { env });
  assert.ok(fs.existsSync(sentinel), 'un upgrade conserva los datos locales');
  await run('sh', [path.join(extract, name, 'uninstall.sh')], { env, input: 'n\n' });
  assert.ok(!fs.existsSync(binary), 'uninstall retira el launcher');
  assert.ok(!fs.existsSync(path.join(home, 'app')), 'uninstall retira el core');
  assert.ok(fs.existsSync(sentinel), 'uninstall conserva los datos');

  // The default folders, where the program and the data share one.
  const shared = path.join(home, '.local/share/mikampus');
  const unit = path.join(home, '.config/systemd/user/mikampus.service');
  const kept = path.join(shared, 'apunte.pdf');
  await run('sh', [path.join(extract, name, 'install.sh')], { env: base });
  assert.match(fs.readFileSync(unit, 'utf8'), /launcher\.js/, 'instala el servicio');
  fs.writeFileSync(kept, 'datos locales');
  const theirs = '[Service]\nExecStart=/otra/copia/src/launcher.js\n';
  const mine = fs.readFileSync(unit, 'utf8');
  fs.writeFileSync(unit, theirs);
  fs.rmSync(calls);
  await run('sh', [path.join(extract, name, 'uninstall.sh')], { env: base, input: 'n\n' });
  assert.equal(fs.readFileSync(unit, 'utf8'), theirs, 'uninstall no toca el servicio de otra copia');
  assert.ok(!fs.existsSync(calls), 'ni llama a systemctl por él');
  assert.ok(fs.existsSync(kept), 'uninstall sin borrar datos los conserva en la carpeta de fábrica');
  assert.ok(!fs.existsSync(path.join(shared, 'versions')), 'y retira el programa');
  await run('sh', [path.join(extract, name, 'install.sh'), '--no-service'], { env: base });
  fs.writeFileSync(unit, mine);
  await run('sh', [path.join(extract, name, 'uninstall.sh')], { env: base, input: 's\n' });
  assert.ok(!fs.existsSync(unit), 'uninstall retira su propio servicio');
  assert.ok(!fs.existsSync(shared), 'y borra los datos solo cuando se lo dicen');
} finally { await rm(home, { recursive: true, force: true }); await rm(extract, { recursive: true, force: true }); }
console.log('✓ distribución Linux: archive, checksum, first-run, stop/start, upgrade y uninstall con preservación');

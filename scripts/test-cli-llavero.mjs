// `mikampus llavero estado` y `mikampus llavero mover`, de punta a punta por el
// binario, contra un llavero falso. El PATH del hijo es solo la carpeta del
// llavero falso y el bus de sesión no se hereda: el real no es alcanzable.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-cli-llavero-'));
const bin = path.join(dir, 'bin');
const store = path.join(dir, 'store');
const dataDir = path.join(dir, 'data');
fs.mkdirSync(bin);
fs.mkdirSync(store);
fs.mkdirSync(dataDir);

fs.writeFileSync(
  path.join(bin, 'secret-tool'),
  `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dir = ${JSON.stringify(dir)};
const args = process.argv.slice(2);
if (fs.existsSync(path.join(dir, 'locked'))) { process.stderr.write('Cannot create an item in a locked collection\\n'); process.exit(1); }
const attrs = args.filter((a) => !a.startsWith('--')).slice(1);
const file = path.join(dir, 'store', crypto.createHash('sha256').update(attrs.join('\\0')).digest('hex'));
if (args[0] === 'store') { fs.writeFileSync(file, fs.readFileSync(0, 'utf8')); process.exit(0); }
if (args[0] === 'lookup') { if (!fs.existsSync(file)) process.exit(1); process.stdout.write(fs.readFileSync(file, 'utf8')); process.exit(0); }
if (args[0] === 'clear') { fs.rmSync(file, { force: true }); process.exit(0); }
process.exit(2);
`,
  { mode: 0o755 }
);

const credentialFile = path.join(dataDir, 'credenciales.env');
const childEnv = { ...process.env, PATH: bin, MIKAMPUS_DATA_DIR: dataDir, MIKAMPUS_CREDENTIALS_FILE: '', MIKAMPUS_DB: '', MIKAMPUS_SILENT: '1' };
delete childEnv.MIKAMPUS_KEYCHAIN;
delete childEnv.DBUS_SESSION_BUS_ADDRESS;

function mikampus(...args) {
  const result = spawnSync(process.execPath, [path.join(root, 'bin', 'mikampus.mjs'), ...args], {
    cwd: dir,
    env: childEnv,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

try {
  if (process.platform === 'linux') {
    fs.writeFileSync(credentialFile, 'MIKAMPUS_PORTAL_USER=ana\nMIKAMPUS_PORTAL_PASSWORD=clave-del-portal\nMIKAMPUS_PVA_TOKEN=token-pva\n', { mode: 0o600 });

    // ── estado: dónde vive cada uno, sin enseñarlo. ──
    let run = mikampus('llavero', 'estado');
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Contraseña del portal: en el archivo/);
    assert.match(run.out, /Token de la PVA: en el archivo/);
    assert.match(run.out, /Contraseña de la PVA: no guardada/);
    assert.match(run.out, /mikampus llavero mover/, 'sugiere mover lo que sigue en el archivo');
    assert.doesNotMatch(run.out, /clave-del-portal|token-pva/, 'nunca imprime un secreto');

    // ── mover con el llavero bloqueado: el archivo queda idéntico. ──
    const before = fs.readFileSync(credentialFile, 'utf8');
    fs.writeFileSync(path.join(dir, 'locked'), '');
    run = mikampus('llavero', 'mover');
    assert.equal(run.code, 1, 'mover que falla sale con error');
    assert.match(run.out, /bloqueado/);
    assert.match(run.out, /no se tocó/);
    assert.equal(fs.readFileSync(credentialFile, 'utf8'), before, 'el archivo quedó como estaba');
    fs.rmSync(path.join(dir, 'locked'));

    // ── mover de verdad. ──
    run = mikampus('llavero', 'mover');
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /2 secreto\(s\) movido\(s\)/);
    const after = fs.readFileSync(credentialFile, 'utf8');
    assert.doesNotMatch(after, /clave-del-portal|token-pva/, 'el archivo ya no tiene los secretos');
    assert.match(after, /^MIKAMPUS_PORTAL_USER=ana$/m);

    run = mikampus('llavero', 'estado');
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Contraseña del portal: en el llavero \(verificada\)/);
    assert.doesNotMatch(run.out, /clave-del-portal|token-pva/);

    // ── una suborden desconocida no hace nada. ──
    run = mikampus('llavero', 'borrar');
    assert.equal(run.code, 1);
    assert.match(run.out, /estado.*mover/);
  }

  // ── El estado dice dónde viven, aunque no haya credencial guardada. ──
  if (process.platform === 'linux') {
    const status = mikampus('status');
    const json = JSON.parse(status.out.slice(status.out.indexOf('{'), status.out.lastIndexOf('}') + 1));
    assert.equal(json.credentialStore.store, 'keychain', '`mikampus status` dice que los secretos están en el llavero');
    assert.equal(json.credentialStore.keychain.backend, 'secret-tool');
  }
  process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'vacio', 'credenciales.env');
  const { fullStatus } = await import('../src/status.js');
  const full = fullStatus(1);
  assert.equal(full.credential, null, 'sin credencial no hay usuario');
  assert.equal(full.credentialStore.store, 'empty', 'pero Ajustes igual sabe dónde se guardaría');
  assert.equal(full.credentialStore.keychain.state, 'off', 'y que el llavero está apagado en los tests');

  // ── con el llavero apagado, mover lo dice y no toca nada. ──
  fs.writeFileSync(credentialFile, 'MIKAMPUS_PORTAL_USER=ana\nMIKAMPUS_PORTAL_PASSWORD=clave\n', { mode: 0o600 });
  childEnv.MIKAMPUS_KEYCHAIN = 'off';
  const run = mikampus('llavero', 'mover');
  assert.equal(run.code, 1);
  assert.match(run.out, /MIKAMPUS_KEYCHAIN=off/);
  assert.match(fs.readFileSync(credentialFile, 'utf8'), /^MIKAMPUS_PORTAL_PASSWORD=clave$/m);
} finally {
  await rm(dir, { recursive: true, force: true });
}

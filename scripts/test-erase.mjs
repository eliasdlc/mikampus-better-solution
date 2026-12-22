// Salir de mikampus: el preview enumera todo lo que la instalación escribió, y
// el borrado no deja secretos, copias ni capturas del portal.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-erase-'));
// Toda ruta que `dataPaths()` sabe resolver tiene que apuntar al temporal. La
// que falte no se aísla: la hereda del entorno y este test la BORRA de verdad.
// PLAYWRIGHT_BROWSERS_PATH es la trampa, porque es la única que un equipo de
// desarrollo suele tener exportada por su cuenta, y ahí `npm test` se lleva
// puesto el Chromium del que dependen los demás tests.
const env = {
  MIKAMPUS_DATA_DIR: dir,
  MIKAMPUS_DB: path.join(dir, 'mikampus.db'),
  MIKAMPUS_CREDENTIALS_FILE: path.join(dir, 'credenciales.env'),
  MIKAMPUS_BACKUP_DIR: path.join(dir, 'backups'),
  MIKAMPUS_RUNTIME_DIR: path.join(dir, 'runtime'),
  PLAYWRIGHT_BROWSERS_PATH: path.join(dir, 'browsers'),
};
Object.assign(process.env, env);

const { erasePreview, eraseTargets, eraseLocalArtifacts, sendEraseResult } = await import('../src/erase.js');
const { teamsStatePath, writeTeamsState } = await import('../src/teams/session.js');
const { diagnosticsDir } = await import('../src/diagnostics.js');

function fakeResponse() {
  return {
    code: 200,
    headers: {},
    body: null,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.code = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

try {
  // Se fabrica una instalación "usada": base, credencial, copias, diagnósticos y
  // runtime, que es exactamente lo que un borrado incompleto suele olvidar.
  fs.mkdirSync(env.MIKAMPUS_BACKUP_DIR, { recursive: true });
  fs.mkdirSync(env.MIKAMPUS_RUNTIME_DIR, { recursive: true });
  fs.mkdirSync(diagnosticsDir, { recursive: true });
  fs.writeFileSync(env.MIKAMPUS_DB, 'datos');
  fs.writeFileSync(`${env.MIKAMPUS_DB}-wal`, 'wal');
  fs.writeFileSync(
    env.MIKAMPUS_CREDENTIALS_FILE,
    'MIKAMPUS_PORTAL_USER=ana\nMIKAMPUS_PORTAL_PASSWORD=clave\nMIKAMPUS_PVA_PASSWORD=clave-pva\nMIKAMPUS_PVA_TOKEN=tok\nMIKAMPUS_PVA_ACCESS_KEY=llave\n'
  );
  fs.writeFileSync(path.join(env.MIKAMPUS_BACKUP_DIR, 'mikampus-2026-07-20.sqlite'), 'copia');
  fs.writeFileSync(path.join(diagnosticsDir, '2026-login.png'), 'captura');
  fs.writeFileSync(path.join(env.MIKAMPUS_RUNTIME_DIR, 'agent.token'), 'token');

  writeTeamsState(teamsStatePath(), { cookies: [] });

  const preview = erasePreview();
  // Antes de borrar nada: ningún objetivo puede caer fuera del temporal. Este
  // test ejecuta un borrado real, así que una ruta heredada del entorno no
  // falla — destruye. Se verifica que el aislamiento existe, no que se quiso.
  for (const target of preview.targets) {
    assert.ok(
      target.path.startsWith(dir + path.sep),
      `el objetivo ${target.id} apunta fuera del temporal (${target.path}); abortá antes de borrarlo`
    );
  }
  const ids = preview.targets.map((target) => target.id);
  for (const required of ['db', 'db-wal', 'db-shm', 'credentials', 'backups', 'diagnostics', 'runtime', 'browsers', 'teams']) {
    assert.ok(ids.includes(required), `el preview enumera ${required}`);
  }
  assert.ok(
    preview.external.some((item) => item.id === 'sessions'),
    'el preview incluye lo que no es un archivo: las sesiones emitidas'
  );
  assert.ok(preview.totalBytes > 0, 'el preview dice cuánto ocupa');
  assert.match(preview.note, /micampus/, 'aclara que la cuenta del portal no se toca');
  assert.ok(
    preview.outsideReach.some((item) => item.id === 'service-worker'),
    'y declara lo que no puede borrar por vos en vez de prometer un borrado total'
  );

  // Con el agente vivo solo se pueden borrar copias y diagnósticos: la base
  // abierta y el runtime son del proceso.
  const runtimeSafe = eraseLocalArtifacts({ onlyRuntimeSafe: true });
  assert.equal(fs.existsSync(diagnosticsDir), false, 'las capturas del portal se van con el borrado en caliente');
  assert.equal(fs.existsSync(env.MIKAMPUS_BACKUP_DIR), false, 'las copias también');
  assert.equal(fs.existsSync(teamsStatePath()), false, 'y las cookies de Teams, que siguen abiertas en Microsoft');
  assert.equal(fs.existsSync(env.MIKAMPUS_DB), true, 'la base abierta no se borra bajo el proceso');
  assert.ok(runtimeSafe.length >= 2);
  // Pero los secretos sí se van en caliente, de los dos lugares: "borrar todo"
  // desde la UI no puede dejar viva la contraseña ni el token de la PVA.
  assert.ok(
    preview.external.some((item) => item.id === 'keychain'),
    'el preview nombra los secretos del llavero, que no son un archivo'
  );
  const left = fs.readFileSync(env.MIKAMPUS_CREDENTIALS_FILE, 'utf8');
  for (const secret of ['clave', 'clave-pva', 'tok', 'llave']) {
    assert.doesNotMatch(left, new RegExp(`=${secret}$`, 'm'), `el borrado en caliente vacía ${secret}`);
  }

  // Con el agente detenido, no queda nada.
  eraseLocalArtifacts();
  for (const target of eraseTargets()) {
    assert.equal(fs.existsSync(target.path), false, `${target.id} quedó eliminado`);
  }

  // La desinstalación que conserva datos preserva SOLO lo preservable.
  fs.mkdirSync(env.MIKAMPUS_BACKUP_DIR, { recursive: true });
  fs.writeFileSync(path.join(env.MIKAMPUS_BACKUP_DIR, 'mikampus-2026-07-21.sqlite'), 'copia');
  fs.writeFileSync(env.MIKAMPUS_CREDENTIALS_FILE, 'MIKAMPUS_PORTAL_USER=ana\n');
  eraseLocalArtifacts({ keep: ['backups'] });
  assert.equal(fs.existsSync(env.MIKAMPUS_BACKUP_DIR), true, 'las copias se conservan si se pidió');
  assert.equal(fs.existsSync(env.MIKAMPUS_CREDENTIALS_FILE), false, 'la credencial nunca se conserva');

  const done = fakeResponse();
  sendEraseResult(done, { cookie: 'sesion=; Max-Age=0', erase: () => ['/copias'] });
  assert.equal(done.code, 200);
  assert.equal(done.headers['Set-Cookie'], 'sesion=; Max-Age=0');
  assert.equal(done.body.ok, true);
  assert.deepEqual(done.body.removed, ['/copias']);
  // Otra falla no es "quedó algo en el llavero": sube a quien llama.
  assert.throws(
    () =>
      sendEraseResult(fakeResponse(), {
        cookie: '',
        erase: () => {
          throw new Error('disco');
        },
      }),
    /disco/
  );

  // Con el llavero bloqueado, el archivo sobrevive al borrado: es el único
  // registro de qué quedó en el llavero. El llavero es uno falso que siempre
  // contesta "bloqueado"; el real no es alcanzable con este PATH.
  if (process.platform === 'linux') {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(
      path.join(bin, 'secret-tool'),
      `#!${process.execPath}\nprocess.stderr.write('Cannot create an item in a locked collection\\n');\nprocess.exit(1);\n`,
      { mode: 0o755 }
    );
    const saved = { PATH: process.env.PATH, MIKAMPUS_KEYCHAIN: process.env.MIKAMPUS_KEYCHAIN, DBUS: process.env.DBUS_SESSION_BUS_ADDRESS };
    process.env.PATH = bin;
    delete process.env.MIKAMPUS_KEYCHAIN;
    delete process.env.DBUS_SESSION_BUS_ADDRESS;
    try {
      fs.writeFileSync(env.MIKAMPUS_CREDENTIALS_FILE, 'MIKAMPUS_PORTAL_USER=ana\nMIKAMPUS_PORTAL_PASSWORD=\nMIKAMPUS_LLAVERO=MIKAMPUS_PORTAL_PASSWORD\n');
      fs.mkdirSync(diagnosticsDir, { recursive: true });
      // El borrado no dice "listo" cuando el llavero se quedó con algo: la web
      // y la CLI reciben un error que nombra qué quedó.
      assert.throws(
        () => eraseLocalArtifacts(),
        (err) => err.secretsNotErased === true && err.pending.includes('MIKAMPUS_PORTAL_PASSWORD') && /Contraseña del portal/.test(err.message),
        'el borrado avisa qué secretos no pudo borrar'
      );
      assert.equal(fs.existsSync(diagnosticsDir), false, 'pero lo demás se borró igual');
      const kept = fs.readFileSync(env.MIKAMPUS_CREDENTIALS_FILE, 'utf8');
      assert.match(kept, /^MIKAMPUS_LLAVERO_POR_BORRAR=.*MIKAMPUS_PORTAL_PASSWORD/m, 'lo que el llavero no soltó queda anotado');
      assert.match(kept, /^MIKAMPUS_PORTAL_USER=$/m, 'y el usuario se vació igual');

      // La respuesta de la web: cierra la sesión igual, porque los datos ya no
      // están, y dice qué quedó en vez de un 500 sin detalle.
      const stuck = fakeResponse();
      sendEraseResult(stuck, { cookie: 'sesion=; Max-Age=0', erase: () => eraseLocalArtifacts({ onlyRuntimeSafe: true }) });
      assert.equal(stuck.code, 500);
      assert.equal(stuck.headers['Set-Cookie'], 'sesion=; Max-Age=0', 'la cookie se limpia aunque el llavero no suelte algo');
      assert.equal(stuck.body.ok, false);
      assert.ok(stuck.body.pending.includes('MIKAMPUS_PORTAL_PASSWORD'));
      assert.ok(Array.isArray(stuck.body.removed));
      assert.match(stuck.body.error, /Contraseña del portal/, 'la web muestra qué quedó');
    } finally {
      process.env.PATH = saved.PATH;
      if (saved.MIKAMPUS_KEYCHAIN !== undefined) process.env.MIKAMPUS_KEYCHAIN = saved.MIKAMPUS_KEYCHAIN;
      if (saved.DBUS !== undefined) process.env.DBUS_SESSION_BUS_ADDRESS = saved.DBUS;
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ erase: preview completo, borrado en caliente sin capturas y desinstalación que preserva solo lo elegido');

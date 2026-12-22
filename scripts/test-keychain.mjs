// El llavero contra un llavero de mentira. Nunca toca el real: el PATH de este
// proceso es SOLO una carpeta temporal con un `secret-tool` (y un `security`)
// falsos que guardan en esa misma carpeta, y el bus de sesión se borra del
// entorno, así que ni el binario real ni el servicio real son alcanzables.
//
// Lo que se prueba: el secreto nunca viaja en argv; cada falla del llavero
// tiene nombre y ninguna cuelga; una contraseña borrada con el llavero
// bloqueado no resucita; mover es todo o nada; y sin llavero todo sigue en el
// archivo, como antes.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-keychain-'));
const bin = path.join(dir, 'bin');
const store = path.join(dir, 'store');
const log = path.join(dir, 'calls.jsonl');
const modeFile = path.join(dir, 'mode');
fs.mkdirSync(bin);
fs.mkdirSync(store);

// El llavero de mentira. Guarda cada entrada en un archivo nombrado por sus
// atributos y anota cada llamada (argv y el largo de stdin, nunca el secreto).
const FAKE_SECRET_TOOL = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dir = ${JSON.stringify(dir)};
const args = process.argv.slice(2);
const input = args[0] === 'store' ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ tool: 'secret-tool', args, stdin: input.length }) + '\\n');
const mode = fs.existsSync(path.join(dir, 'mode')) ? fs.readFileSync(path.join(dir, 'mode'), 'utf8').trim() : 'ok';
if (mode === 'hang') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000); process.exit(0); }
// 'slow': cada llamada tarda, para que dos procesos se pisen a propósito.
if (mode === 'slow') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
// 'echo': una herramienta indiscreta que repite en stderr lo que recibió.
if (mode === 'echo') { process.stderr.write('falló con: ' + input + ' ' + args.join(' ') + '\\n'); process.exit(1); }
if (mode === 'locked') { process.stderr.write('Cannot create an item in a locked collection\\n'); process.exit(1); }
if (mode === 'noclear' && args[0] === 'clear') { process.stderr.write('Cannot create an item in a locked collection\\n'); process.exit(1); }
if (mode === 'unavailable') { process.stderr.write('The name org.freedesktop.secrets was not provided by any .service files\\n'); process.exit(1); }
const attrs = args.filter((a) => !a.startsWith('--')).slice(1);
const file = path.join(dir, 'store', crypto.createHash('sha256').update(attrs.join('\\0')).digest('hex'));
// 'silentlocked' imita al secret-tool real sin pantalla (medido en un
// dbus-run-session aislado): con la colección bloqueada, lookup y clear salen
// con 1 y stderr VACÍO, igual que "no está"; search sí lista la entrada.
if (args[0] === 'search') {
  if (fs.existsSync(file)) {
    if (mode === 'silentlocked') process.stderr.write('secret-tool: Cannot get secret of a locked object\\n');
    process.stdout.write('[/1]\\nlabel = mikampus\\n');
  }
  process.exit(0);
}
if (mode === 'silentlocked' && (args[0] === 'lookup' || args[0] === 'clear' || args[0] === 'store')) {
  if (args[0] === 'store') process.stderr.write('secret-tool: Cannot create an item in a locked collection\\n');
  process.exit(1);
}
if (args[0] === 'store') { fs.writeFileSync(file, input); process.exit(0); }
if (args[0] === 'lookup') {
  if (!fs.existsSync(file)) process.exit(1);
  process.stdout.write(fs.readFileSync(file, 'utf8') + (mode === 'corrupt' || mode === 'noclear' ? 'x' : ''));
  process.exit(0);
}
if (args[0] === 'clear') { fs.rmSync(file, { force: true }); process.exit(0); }
process.stderr.write('uso\\n'); process.exit(2);
`;

const FAKE_SECURITY = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const dir = ${JSON.stringify(dir)};
let args = process.argv.slice(2);
const input = args[0] === '-i' ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ tool: 'security', args, stdin: input.length }) + '\\n');
if (args[0] === '-i') args = input.trim().split(/\\s+/);
const opt = (flag) => args[args.indexOf(flag) + 1];
const file = path.join(dir, 'store', 'mac-' + Buffer.from(opt('-s') + '|' + opt('-a')).toString('hex'));
if (args[0] === 'add-generic-password') { fs.writeFileSync(file, Buffer.from(opt('-X'), 'hex')); process.exit(0); }
if (args[0] === 'find-generic-password') {
  if (!fs.existsSync(file)) { process.stderr.write('The specified item could not be found in the keychain.\\n'); process.exit(44); }
  process.stdout.write(fs.readFileSync(file, 'utf8') + '\\n'); process.exit(0);
}
if (args[0] === 'delete-generic-password') {
  if (!fs.existsSync(file)) { process.stderr.write('The specified item could not be found in the keychain.\\n'); process.exit(44); }
  fs.rmSync(file); process.exit(0);
}
process.exit(2);
`;

fs.writeFileSync(path.join(bin, 'secret-tool'), FAKE_SECRET_TOOL, { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'security'), FAKE_SECURITY, { mode: 0o755 });

// El aislamiento, antes de importar nada: solo el llavero falso es alcanzable.
process.env.PATH = bin;
delete process.env.DBUS_SESSION_BUS_ADDRESS;
delete process.env.MIKAMPUS_KEYCHAIN;
const credentialFile = path.join(dir, 'data', 'credenciales.env');
process.env.MIKAMPUS_CREDENTIALS_FILE = credentialFile;

const keychain = await import('../src/keychain.js');
const credentials = await import('../src/credentialStore.js');

const setMode = (mode) => fs.writeFileSync(modeFile, mode);
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
const resetCalls = () => fs.rmSync(log, { force: true });
const fileText = () => fs.readFileSync(credentialFile, 'utf8');
const instance = 'abcdef0123456789';
const secret = 'clave con espacios #1 "ñ"';

try {
  if (process.platform === 'linux') {
    // ── 0. El aislamiento es real. ──
    assert.equal(process.env.PATH, bin, 'el PATH del test es solo el llavero falso');
    assert.equal(keychain.keychainBackend(), 'secret-tool');

    // ── 1. keychain.js: ida y vuelta, por stdin. ──
    setMode('ok');
    assert.deepEqual(keychain.keychainGet(instance, 'MIKAMPUS_PORTAL_PASSWORD'), { state: 'missing' }, 'sin entrada es "missing", no un error');
    assert.equal(keychain.keychainSet(instance, 'MIKAMPUS_PORTAL_PASSWORD', secret).state, 'ok');
    assert.deepEqual(keychain.keychainGet(instance, 'MIKAMPUS_PORTAL_PASSWORD'), { state: 'ok', value: secret }, 'vuelve intacta');
    for (const call of calls()) {
      assert.ok(!call.args.some((arg) => arg.includes('clave')), 'el secreto nunca está en argv');
    }
    assert.ok(calls().some((call) => call.args[0] === 'store' && call.stdin === secret.length), 'viajó por stdin');
    assert.equal(keychain.keychainDelete(instance, 'MIKAMPUS_PORTAL_PASSWORD').state, 'ok');
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PORTAL_PASSWORD').state, 'missing');

    // ── 2. Cada falla tiene nombre. ──
    setMode('locked');
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN').state, 'locked');
    setMode('unavailable');
    assert.equal(keychain.keychainSet(instance, 'MIKAMPUS_PVA_TOKEN', 'x').state, 'unavailable');
    setMode('hang');
    const started = Date.now();
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN', { timeoutMs: 400 }).state, 'timeout', 'colgado es "timeout"');
    assert.ok(Date.now() - started < 5000, 'y no espera más que su timeout');
    // El secret-tool real sin pantalla: bloqueado sale igual que "no está".
    setMode('ok');
    keychain.keychainSet(instance, 'MIKAMPUS_PVA_TOKEN', 'x');
    setMode('silentlocked');
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN').state, 'locked', 'una entrada bloqueada no se confunde con una que falta');
    assert.equal(keychain.keychainDelete(instance, 'MIKAMPUS_PVA_TOKEN').state, 'locked', 'ni un borrado que no se hizo con uno que sí');
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_ACCESS_KEY').state, 'missing', 'lo que de verdad falta sigue siendo "missing"');
    setMode('ok');
    keychain.keychainDelete(instance, 'MIKAMPUS_PVA_TOKEN');
    setMode('ok');
    resetCalls();
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN', { env: { MIKAMPUS_KEYCHAIN: 'off' } }).state, 'off');
    assert.equal(calls().length, 0, 'apagado ni siquiera lanza la herramienta');
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN', { env: { PATH: path.join(dir, 'vacio') } }).state, 'unsupported', 'sin la herramienta es "unsupported"');
    assert.throws(() => keychain.keychainSet(instance, 'MIKAMPUS_PVA_TOKEN', ''), /vacíos/);
    assert.throws(() => keychain.keychainGet('../x', 'MIKAMPUS_PVA_TOKEN'), /instancia/);

    // ── 3. macOS: `security -i` por stdin, en hex. ──
    resetCalls();
    assert.equal(keychain.keychainSet(instance, 'MIKAMPUS_PVA_TOKEN', secret, { platform: 'darwin' }).state, 'ok');
    assert.deepEqual(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN', { platform: 'darwin' }), { state: 'ok', value: secret });
    assert.equal(keychain.keychainDelete(instance, 'MIKAMPUS_PVA_TOKEN', { platform: 'darwin' }).state, 'ok');
    assert.equal(keychain.keychainGet(instance, 'MIKAMPUS_PVA_TOKEN', { platform: 'darwin' }).state, 'missing');
    assert.deepEqual(calls()[0].args, ['-i'], 'la escritura en macOS solo lleva -i en argv');

    // ── 4. Un login nuevo escribe en el llavero; el archivo no tiene la clave. ──
    credentials.resetKeychainMemory();
    credentials.ensureCredentialFile();
    credentials.writeCredential({ username: 'ana', password: secret });
    assert.ok(!fileText().includes('clave'), 'la contraseña no quedó en el archivo');
    assert.match(fileText(), /^MIKAMPUS_PORTAL_USER=ana$/m, 'el usuario sí');
    assert.match(fileText(), /^MIKAMPUS_LLAVERO=MIKAMPUS_PORTAL_PASSWORD$/m, 'y el índice dice dónde está');
    assert.deepEqual(credentials.readCredential(), { username: 'ana', password: secret });
    const info = credentials.credentialInfo();
    assert.equal(info.store, 'keychain', 'la UI sabe que está en el llavero');
    assert.equal(info.keychain.backend, 'secret-tool');
    assert.ok(!JSON.stringify(info).includes('clave'), 'la info nunca lleva la contraseña');

    // ── 5. La caché: no se lanza un proceso por request, y se invalida sola. ──
    resetCalls();
    for (let i = 0; i < 20; i++) credentials.readCredential();
    assert.equal(calls().length, 0, 'veinte lecturas seguidas salen de la caché');
    // Otro proceso de mikampus cambia la contraseña: escribe el llavero y el archivo.
    keychain.keychainSet(credentials.keychainInstance(credentialFile), 'MIKAMPUS_PORTAL_PASSWORD', 'otra-clave');
    fs.appendFileSync(credentialFile, '# tocado por otro proceso\n');
    assert.equal(credentials.readCredential().password, 'otra-clave', 'un cambio del archivo invalida la caché');

    // ── 6. Una edición a mano en el archivo manda. ──
    fs.writeFileSync(credentialFile, fileText().replace(/^MIKAMPUS_PORTAL_PASSWORD=.*$/m, 'MIKAMPUS_PORTAL_PASSWORD=escrita-a-mano'));
    assert.equal(credentials.readCredential().password, 'escrita-a-mano');
    assert.equal(credentials.credentialInfo().store, 'file');

    // ── 7. Cerrar sesión con el llavero bloqueado: no resucita. ──
    credentials.writeCredential({ username: 'ana', password: 'clave-buena' });
    credentials.writePvaPassword('clave-pva');
    credentials.writePvaToken('token-de-prueba');
    assert.equal(credentials.credentialInfo().store, 'keychain');
    setMode('locked');
    credentials.resetKeychainMemory();
    credentials.deleteCredential();
    assert.equal(credentials.readCredential(), null, 'cerrar sesión cierra aunque el llavero no deje borrar');
    assert.match(fileText(), /^MIKAMPUS_LLAVERO_POR_BORRAR=MIKAMPUS_PORTAL_PASSWORD$/m, 'queda anotada para borrar');
    setMode('ok');
    credentials.resetKeychainMemory();
    fs.appendFileSync(credentialFile, 'MIKAMPUS_PORTAL_USER=ana\n');
    assert.equal(credentials.readCredential(), null, 'con el llavero desbloqueado, la contraseña borrada sigue borrada');
    assert.equal(credentials.readPvaToken(), 'token-de-prueba', 'y la PVA no se enteró');

    // El próximo borrado barre lo pendiente.
    credentials.forgetPvaToken();
    assert.doesNotMatch(fileText(), /^MIKAMPUS_LLAVERO_POR_BORRAR=MIKAMPUS/m, 'lo pendiente se borró');
    assert.equal(keychain.keychainGet(credentials.keychainInstance(credentialFile), 'MIKAMPUS_PORTAL_PASSWORD').state, 'missing');

    // ── 8. Escribir con el llavero bloqueado: va al archivo, nunca se pierde. ──
    setMode('locked');
    credentials.resetKeychainMemory();
    credentials.writeCredential({ username: 'ana', password: 'clave-nueva' });
    assert.match(fileText(), /^MIKAMPUS_PORTAL_PASSWORD=clave-nueva$/m, 'sin llavero, la clave va al archivo');
    assert.deepEqual(credentials.readCredential(), { username: 'ana', password: 'clave-nueva' });
    assert.equal(credentials.credentialInfo().keychain.state, 'locked', 'y la UI sabe por qué');

    // ── 9. Leer con el llavero bloqueado: nombre, no cuelgue, y no insiste. ──
    credentials.resetKeychainMemory();
    resetCalls();
    assert.throws(() => credentials.readPvaCredential(), { name: 'KeychainUnreadableError' }, 'bloqueado es un error con nombre');
    assert.throws(() => credentials.readPvaCredential(), { name: 'KeychainUnreadableError' });
    assert.equal(calls().length, 1, 'tras una falla no se vuelve a lanzar la herramienta enseguida');
    setMode('ok');
    credentials.resetKeychainMemory();
    assert.deepEqual(credentials.readPvaCredential(), { username: 'ana', password: 'clave-pva' }, 'desbloqueado, vuelve');

    // ── 10. Mover es todo o nada. ──
    const before = fileText();
    setMode('corrupt');
    credentials.resetKeychainMemory();
    const failed = credentials.moveSecretsToKeychain();
    assert.equal(failed.ok, false, 'un llavero que devuelve otra cosa aborta');
    assert.equal(fileText(), before, 'y el archivo queda idéntico');
    setMode('ok');
    assert.equal(
      keychain.keychainGet(credentials.keychainInstance(credentialFile), 'MIKAMPUS_PORTAL_PASSWORD').state,
      'missing',
      'lo que alcanzó a escribir se borró del llavero'
    );
    setMode('locked');
    assert.equal(credentials.moveSecretsToKeychain().state, 'locked');
    assert.equal(fileText(), before, 'bloqueado tampoco toca el archivo');
    setMode('ok');
    credentials.resetKeychainMemory();
    const moved = credentials.moveSecretsToKeychain();
    assert.equal(moved.ok, true);
    assert.deepEqual(moved.moved, ['MIKAMPUS_PORTAL_PASSWORD']);
    assert.doesNotMatch(fileText(), /clave-nueva/, 'movida, ya no está en el archivo');
    credentials.resetKeychainMemory();
    assert.deepEqual(credentials.readCredential(), { username: 'ana', password: 'clave-nueva' }, 'y se lee del llavero');
    const checked = credentials.verifyKeychainSecrets();
    assert.equal(checked.checks.MIKAMPUS_PORTAL_PASSWORD, 'present');
    assert.ok(!JSON.stringify(checked).includes('clave'), 'el estado nunca enseña un secreto');

    // ── 11. Borrar todo vacía los dos lugares. ──
    credentials.markPvaAutolinkRejected('huella');
    assert.deepEqual(credentials.eraseAllSecrets(), []);
    for (const key of credentials.SECRET_KEYS) {
      assert.equal(keychain.keychainGet(credentials.keychainInstance(credentialFile), key).state, 'missing', `${key} salió del llavero`);
    }
    assert.equal(credentials.readCredential(), null);
    assert.equal(credentials.readPvaToken(), null);
    assert.equal(credentials.credentialStoreInfo().store, 'empty');

    // ── 12. Un archivo viejo con todo adentro se lee sin tocar el llavero. ──
    fs.writeFileSync(credentialFile, 'MIKAMPUS_PORTAL_USER=juan\nMIKAMPUS_PORTAL_PASSWORD=clave-vieja\nMIKAMPUS_PVA_TOKEN=tok\n');
    resetCalls();
    credentials.resetKeychainMemory();
    assert.deepEqual(credentials.readCredential(), { username: 'juan', password: 'clave-vieja' });
    assert.equal(credentials.readPvaToken(), 'tok');
    assert.equal(credentials.readPvaCredential(), null);
    assert.equal(calls().length, 0, 'lo que está en el archivo no lanza ningún proceso');

    // ── F1. Bloqueado no es "sin credencial". ──
    const kcInstance = credentials.keychainInstance(credentialFile);
    setMode('ok');
    credentials.resetKeychainMemory();
    fs.rmSync(credentialFile);
    credentials.writeCredential({ username: 'ana', password: 'clave-portal' });
    credentials.writePvaPassword('clave-pva');
    credentials.markPvaAutolinkRejected('huella-x');
    setMode('locked');
    credentials.resetKeychainMemory();
    const { hasLiveCredentials } = await import('../src/session.js');
    const moodleSession = await import('../src/moodle/session.js');
    const auth = await import('../src/auth.js');
    resetCalls();
    assert.equal(hasLiveCredentials(), true, 'bloqueado sigue habiendo credencial: el disparo y el watcher no se cancelan');
    assert.equal(moodleSession.hasPvaCredential(), true, 'y la PVA sigue vinculada');
    assert.equal(calls().length, 0, 'saber si hay credencial no lanza el llavero');
    assert.throws(
      () => credentials.readCredential(),
      (err) => err.keychainUnreadable === true && err.state === 'locked' && /desbloquea/.test(err.message),
      'leerla bloqueada es un error con nombre, no un null'
    );
    const reply = {};
    const res = {
      status(code) {
        reply.code = code;
        return this;
      },
      json(body) {
        reply.body = body;
        return this;
      },
    };
    auth.authMiddleware({ path: '/estado', headers: {}, method: 'GET' }, res, () => {});
    assert.doesNotMatch(String(reply.body?.error), /No hay credencial/, 'el middleware no saca al estudiante por un llavero bloqueado');
    // El carril de escritura tampoco: preguntar si hay credencial no la lee.
    const { laneGuard } = await import('../src/writeLane.js');
    process.env.MIKAMPUS_AGENT_TOKEN = 'agente-de-prueba';
    let passed = false;
    laneGuard({ headers: { host: '127.0.0.1', 'x-mikampus-agent-token': 'agente-de-prueba' } }, res, () => {
      passed = true;
    });
    assert.equal(passed, true, 'un llavero bloqueado no tumba el carril con un 500');
    // Sin la contraseña de la PVA guardada, el autolink tendría que mirar la
    // marca de rechazo; bloqueada, no se intenta.
    fs.writeFileSync(credentialFile, fileText().replace(/,MIKAMPUS_PVA_PASSWORD/, ''));
    let attempts = 0;
    const link = await auth.linkPvaOnLogin({
      username: 'ana',
      portalPassword: 'clave-portal',
      fetchImpl: async () => {
        attempts++;
        throw new Error('sin red');
      },
    });
    assert.equal(attempts, 0, 'sin poder leer la marca de rechazo, no se gasta un intento de login');
    assert.equal(link.linked, false);

    // ── F2. Escrita pero no verificada: no queda huérfana en el llavero. ──
    setMode('ok');
    credentials.resetKeychainMemory();
    fs.rmSync(credentialFile);
    keychain.keychainDelete(kcInstance, 'MIKAMPUS_PORTAL_PASSWORD');
    setMode('corrupt');
    credentials.writeCredential({ username: 'ana', password: 'clave-f2' });
    setMode('ok');
    assert.equal(keychain.keychainGet(kcInstance, 'MIKAMPUS_PORTAL_PASSWORD').state, 'missing', 'la copia sin verificar se borró del llavero');
    // Y si el rollback de mover no puede borrar, queda anotada.
    credentials.resetKeychainMemory();
    setMode('noclear');
    const rolled = credentials.moveSecretsToKeychain();
    assert.equal(rolled.ok, false);
    assert.match(fileText(), /^MIKAMPUS_PORTAL_PASSWORD=clave-f2$/m, 'el secreto sigue en el archivo');
    assert.match(fileText(), /^MIKAMPUS_LLAVERO_POR_BORRAR=MIKAMPUS_PORTAL_PASSWORD$/m, 'lo que el rollback no pudo borrar queda pendiente');
    setMode('ok');
    credentials.resetKeychainMemory();
    credentials.forgetPvaToken();
    assert.equal(keychain.keychainGet(kcInstance, 'MIKAMPUS_PORTAL_PASSWORD').state, 'missing', 'y se borra en el próximo barrido');

    // ── F3. Cerrar sesión y borrar todo prueban todas las llaves. ──
    keychain.keychainSet(kcInstance, 'MIKAMPUS_PVA_TOKEN', 'token-sin-indice');
    credentials.deletePvaCredential();
    assert.equal(keychain.keychainGet(kcInstance, 'MIKAMPUS_PVA_TOKEN').state, 'missing', 'una entrada fuera del índice también se borra');
    keychain.keychainSet(kcInstance, 'MIKAMPUS_PVA_ACCESS_KEY', 'llave-sin-archivo');
    fs.rmSync(credentialFile);
    assert.deepEqual(credentials.eraseAllSecrets(), []);
    assert.equal(keychain.keychainGet(kcInstance, 'MIKAMPUS_PVA_ACCESS_KEY').state, 'missing', 'borrar todo limpia el llavero aunque el archivo no exista');

    // Costo medido de una lectura del llavero (aquí, contra el falso).
    fs.writeFileSync(credentialFile, 'MIKAMPUS_PORTAL_USER=juan\nMIKAMPUS_PORTAL_PASSWORD=clave-vieja\n');
    credentials.moveSecretsToKeychain();
    const rounds = 10;
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < rounds; i++) {
      credentials.resetKeychainMemory();
      credentials.readCredential();
    }
    const perCall = Number(process.hrtime.bigint() - t0) / 1e6 / rounds;
    console.log(`lectura del llavero sin caché: ${perCall.toFixed(1)} ms por llamada (secret-tool falso en Node)`);
  }

  if (process.platform === 'linux') {
    // ── R2-F1. Procesos que escriben a la vez no pierden secretos del índice. ──
    // Cada uno es un proceso de verdad y el llavero falso tarda 300 ms por
    // llamada, así que las escrituras se solapan siempre, no por suerte.
    const childFile = path.join(dir, 'child.mjs');
    fs.writeFileSync(
      childFile,
      `const store = await import(${JSON.stringify(path.resolve('src/credentialStore.js'))});
const [op, value] = process.argv.slice(2);
if (op === 'token') store.writePvaToken(value);
if (op === 'access') store.writePvaAccessKey(value);
if (op === 'login') store.writeCredential({ username: 'ana', password: value });
if (op === 'pva') store.writePvaPassword(value);
if (op === 'forget') store.forgetPvaToken();
if (op === 'unlink') store.deletePvaCredential();
if (op === 'erase') store.eraseAllSecrets();
if (op === 'move') store.moveSecretsToKeychain();
`
    );
    const childEnv = { ...process.env };
    const runAll = (ops) =>
      Promise.all(
        ops.map(
          ([op, value]) =>
            new Promise((resolve, reject) => {
              const child = spawn(process.execPath, [childFile, op, value ?? ''], { env: childEnv, stdio: ['ignore', 'ignore', 'pipe'] });
              let err = '';
              child.stderr.on('data', (chunk) => (err += chunk));
              child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${op} salió con ${code}: ${err}`))));
            })
        )
      );
    // Cada secreto está o legible por el índice, o anotado para borrar.
    const assertNoOrphans = (when) => {
      credentials.resetKeychainMemory();
      const { locations, pendingDelete } = credentials.credentialLocations();
      for (const key of credentials.SECRET_KEYS) {
        setMode('ok');
        const inKeychain = keychain.keychainGet(credentials.keychainInstance(credentialFile), key).state === 'ok';
        if (inKeychain) {
          assert.ok(locations[key] === 'keychain' || pendingDelete.includes(key), `${when}: ${key} quedó en el llavero sin índice ni pendiente`);
        }
      }
    };

    setMode('ok');
    fs.writeFileSync(credentialFile, 'OTRA_COSA=1\nMIKAMPUS_PORTAL_USER=ana\n');
    for (const entry of fs.readdirSync(store)) fs.rmSync(path.join(store, entry));
    setMode('slow');
    await runAll([
      ['token', 'token-a'],
      ['access', 'llave-b'],
      ['login', 'clave-c'],
      ['pva', 'clave-pva-d'],
    ]);
    setMode('ok');
    credentials.resetKeychainMemory();
    assert.equal(credentials.readPvaToken(), 'token-a', 'el token de un proceso sobrevive a la escritura de otro');
    assert.equal(credentials.readPvaAccessKey(), 'llave-b', 'y la llave de acceso del otro también');
    assert.deepEqual(credentials.readCredential(), { username: 'ana', password: 'clave-c' }, 'y el login que cayó en medio');
    assert.equal(credentials.readPvaCredential()?.password, 'clave-pva-d');
    assert.match(fileText(), /^OTRA_COSA=1$/m, 'una línea ajena sobrevive');
    assertNoOrphans('escrituras a la vez');

    setMode('slow');
    await runAll([['unlink'], ['token', 'token-e'], ['forget'], ['login', 'clave-f'], ['access', 'llave-g']]);
    assert.match(fileText(), /^MIKAMPUS_PORTAL_USER=ana$/m, 'el usuario sobrevive a borrados y escrituras a la vez');
    assert.match(fileText(), /^OTRA_COSA=1$/m);
    assertNoOrphans('borrados y escrituras a la vez');

    fs.writeFileSync(credentialFile, fileText().replace(/^MIKAMPUS_PVA_PASSWORD=.*$/m, 'MIKAMPUS_PVA_PASSWORD=en-el-archivo'));
    setMode('slow');
    await runAll([['erase'], ['access', 'llave-h'], ['move'], ['token', 'token-i']]);
    assertNoOrphans('borrar todo, mover y escribir a la vez');

    // ── R2-F1. Un lock de un proceso muerto no bloquea un login. ──
    setMode('ok');
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    fs.writeFileSync(`${credentialFile}.lock`, JSON.stringify({ pid: Number(dead.stdout), at: Date.now(), token: 'muerto' }));
    let t = Date.now();
    credentials.writeCredential({ username: 'ana', password: 'tras-un-muerto' });
    assert.ok(Date.now() - t < 2000, 'el lock de un proceso muerto se detecta enseguida');
    assert.equal(fs.existsSync(`${credentialFile}.lock`), false, 'y no queda lock después');
    // Uno vivo pero viejo (un proceso colgado) caduca.
    fs.writeFileSync(`${credentialFile}.lock`, JSON.stringify({ pid: process.ppid, at: Date.now() - 60_000, token: 'viejo' }));
    t = Date.now();
    credentials.writePvaToken('tras-un-viejo');
    assert.ok(Date.now() - t < 2000, 'un lock vencido no espera');
    credentials.resetKeychainMemory();
    assert.equal(credentials.readPvaToken(), 'tras-un-viejo');

    // ── R2-F3. El mismo archivo por un enlace simbólico es la misma instancia. ──
    const linked = path.join(dir, 'enlace');
    fs.symlinkSync(path.dirname(credentialFile), linked);
    assert.equal(
      credentials.keychainInstance(path.join(linked, 'credenciales.env')),
      credentials.keychainInstance(credentialFile),
      'un symlink al data dir no crea otra instancia'
    );

    // ── R2-F4. Lo que la herramienta escribe en stderr no sale a ninguna parte. ──
    const leaked = 'secreto-que-no-sale-42';
    setMode('echo');
    credentials.resetKeychainMemory();
    const direct = keychain.keychainSet(instance, 'MIKAMPUS_PVA_TOKEN', leaked);
    assert.ok(!JSON.stringify(direct).includes(leaked), 'el resultado de keychain.js no trae el stderr');
    credentials.writePvaToken(leaked);
    assert.ok(!JSON.stringify(credentials.credentialStoreInfo()).includes(leaked), 'el estado no trae el stderr');
    assert.ok(!JSON.stringify(credentials.keychainStatus()).includes(leaked));
    assert.ok(typeof credentials.keychainStatus().reason === 'string', 'trae una razón con nombre');
    fs.writeFileSync(credentialFile, fileText().replace(/^MIKAMPUS_PVA_TOKEN=.*$/m, 'MIKAMPUS_PVA_TOKEN='));
    fs.appendFileSync(credentialFile, 'MIKAMPUS_LLAVERO=MIKAMPUS_PVA_TOKEN\n');
    credentials.resetKeychainMemory();
    try {
      credentials.readPvaToken();
    } catch (err) {
      assert.ok(!`${err.message} ${JSON.stringify(err)}`.includes(leaked), 'el error no trae el stderr');
    }
    fs.writeFileSync(credentialFile, fileText().replace(/^MIKAMPUS_PVA_TOKEN=.*$/m, `MIKAMPUS_PVA_TOKEN=${leaked}`));
    const cli = spawnSync(process.execPath, [path.resolve('bin/mikampus.mjs'), 'llavero', 'mover'], { env: childEnv, encoding: 'utf8' });
    assert.ok(!`${cli.stdout}${cli.stderr}`.includes(leaked), 'mover no lo imprime');
    const estado = spawnSync(process.execPath, [path.resolve('bin/mikampus.mjs'), 'llavero', 'estado'], { env: childEnv, encoding: 'utf8' });
    assert.ok(!`${estado.stdout}${estado.stderr}`.includes(leaked), 'estado tampoco');
    setMode('ok');
  }

  // ── 13. MIKAMPUS_KEYCHAIN=off: todo en el archivo, ninguna llamada. ──
  process.env.MIKAMPUS_KEYCHAIN = 'off';
  fs.rmSync(credentialFile, { force: true });
  resetCalls();
  credentials.resetKeychainMemory();
  credentials.writeCredential({ username: 'ana', password: 'clave-off' });
  assert.match(fileText(), /^MIKAMPUS_PORTAL_PASSWORD=clave-off$/m);
  assert.doesNotMatch(fileText(), /^MIKAMPUS_LLAVERO/m,'sin llavero, el archivo no gana líneas que no usa');
  assert.equal(calls().length, 0, 'apagado no lanza ningún proceso');
  assert.equal(credentials.credentialInfo().store, 'file');
  assert.equal(credentials.credentialInfo().keychain.state, 'off');
  assert.equal(credentials.moveSecretsToKeychain().state, 'off');
} finally {
  await rm(dir, { recursive: true, force: true });
}

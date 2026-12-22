import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataPaths } from './paths.js';
import { keychainBackend, keychainDelete, keychainGet, keychainMode, keychainSet } from './keychain.js';

// Las credenciales de mikampus tienen dos lugares posibles, y este módulo es el
// único que sabe cuál es cuál:
//
// - El llavero del sistema (src/keychain.js) guarda los secretos: las dos
//   contraseñas, el token y la llave de acceso de la PVA, y la huella de la
//   contraseña que la PVA ya rechazó. Un login nuevo los escribe ahí.
// - El archivo `credenciales.env` del data dir (0600) guarda el usuario, el
//   índice de qué secretos están en el llavero y, donde no hay llavero (un
//   servidor sin sesión de escritorio, o MIKAMPUS_KEYCHAIN=off), los secretos
//   mismos, como siempre.
//
// La regla de lectura, por llave: si el archivo tiene un valor, manda el
// archivo (así una instalación vieja sigue igual hasta `mikampus llavero
// mover`, y una edición a mano aplica en la próxima operación). Si está vacío y
// el índice dice que está en el llavero, se lee del llavero. Si no, no hay.
//
// El índice es lo que hace seguro el borrado: cerrar sesión saca la llave del
// índice en el archivo ANTES de tocar el llavero. Si el llavero no deja borrar
// (bloqueado, sin servicio), la llave queda anotada como pendiente de borrar,
// pero nunca vuelve a leerse: una contraseña rechazada no puede resucitar y
// gastar un intento contra una cuenta que se bloquea.
//
// El archivo existe siempre (se crea vacío al arrancar) para que la persona
// sepa dónde está y qué llaves lleva, aunque todavía no haya entrado.

export const USER_KEY = 'MIKAMPUS_PORTAL_USER';
export const PASSWORD_KEY = 'MIKAMPUS_PORTAL_PASSWORD';

// La PVA (el Moodle de PUCMM) es la segunda fuente y pide su propia
// contraseña: el usuario es el mismo del portal, la contraseña no. Su token de
// Web Service no vive en la base, porque no caduca solo: vale hasta que
// alguien lo revoque, así que es una credencial y no un dato. Por eso tampoco
// entra a los backups, que copian la base y nada más.
export const PVA_PASSWORD_KEY = 'MIKAMPUS_PVA_PASSWORD';
export const PVA_TOKEN_KEY = 'MIKAMPUS_PVA_TOKEN';
// La tercera credencial del dominio, y la más fácil de confundir con un dato:
// `userprivateaccesskey` viene dentro de la respuesta de site_info y abre el
// calendario y los archivos SIN sesión. Sirve para bajar materiales por
// tokenpluginfile.php, que no deja el token en la query.
export const PVA_ACCESS_KEY_KEY = 'MIKAMPUS_PVA_ACCESS_KEY';
// La huella de la contraseña del portal que la PVA YA rechazó. Es lo que evita
// gastar un intento por login contra una cuenta que puede bloquearse. Es un
// sha256 sin sal de usuario y contraseña: se puede atacar por diccionario, así
// que se guarda como un secreto más.
export const PVA_AUTOLINK_KEY = 'MIKAMPUS_PVA_AUTOLINK_RECHAZADA';

// Las llaves que pueden vivir en el llavero. El usuario no: no es secreto, y
// tenerlo en el archivo es lo que deja ver de un vistazo quién está guardado.
export const SECRET_KEYS = [PASSWORD_KEY, PVA_PASSWORD_KEY, PVA_TOKEN_KEY, PVA_ACCESS_KEY_KEY, PVA_AUTOLINK_KEY];

// Cómo se llaman para el estudiante, en la CLI y en los errores.
export const SECRET_LABELS = {
  [PASSWORD_KEY]: 'Contraseña del portal',
  [PVA_PASSWORD_KEY]: 'Contraseña de la PVA',
  [PVA_TOKEN_KEY]: 'Token de la PVA',
  [PVA_ACCESS_KEY_KEY]: 'Llave de acceso de la PVA',
  [PVA_AUTOLINK_KEY]: 'Marca de contraseña rechazada por la PVA',
};

// El índice: qué llaves están en el llavero. Y las que hay que borrar del
// llavero pero el llavero no dejó.
export const KEYCHAIN_INDEX_KEY = 'MIKAMPUS_LLAVERO';
export const KEYCHAIN_PENDING_KEY = 'MIKAMPUS_LLAVERO_POR_BORRAR';

const HEADER = [
  '# Credenciales que usa mikampus para entrar por ti. Son dos fuentes.',
  '# MiCampus (PeopleSoft): usuario y contraseña del portal.',
  '# PVA: el MISMO usuario, con SU propia contraseña, y el token que',
  '# mikampus saca con ella. El token no caduca: vale hasta que se revoque.',
  '# Donde hay llavero del sistema, los secretos viven ahí y no en este archivo:',
  `# ${KEYCHAIN_INDEX_KEY} dice cuáles. \`mikampus llavero estado\` lo explica.`,
  '# Iniciar sesión en la app las escribe; cerrar sesión las borra de los dos lugares.',
  '# Puedes escribir una contraseña aquí a mano: manda sobre la del llavero.',
  '# Si una fuente rechaza su contraseña, mikampus borra la suya y deja la otra.',
].join('\n');

export function credentialFilePath(env = process.env) {
  return dataPaths(env).credentials;
}

function parse(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(["\\])/g, '$1');
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

// Un valor con espacios, `#` o comillas se guarda entre comillas dobles para
// que el parser de arriba (y dotenv, si alguien lo lee con él) lo recupere igual.
function quote(value) {
  return /[\s#"'\\]/.test(value) ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : value;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

// La huella del archivo: cambia con cada escritura (la escritura es un rename,
// así que cambia el inode). Es lo que invalida la caché del llavero cuando otro
// proceso (la CLI, el MCP, el agente) cambió algo.
function stampOf(file) {
  try {
    const stats = fs.statSync(file);
    return `${stats.ino}:${stats.mtimeMs}:${stats.size}`;
  } catch {
    return 'none';
  }
}

function readState(file) {
  const text = readText(file);
  if (text == null) return null;
  return { values: parse(text), stamp: stampOf(file) };
}

// Escritura atómica y solo legible por el dueño: donde no hay llavero la
// contraseña va en claro, y los permisos del archivo son lo que la protege.
function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

// ── El lock entre procesos ────────────────────────────────────────────────

// Varios procesos escriben este archivo: el agente, la CLI, el timer de
// aula-a-kino, el MCP. Sin un lock, dos escrituras a la vez leen el mismo índice
// viejo y la segunda borra lo que agregó la primera: el secreto queda en el
// llavero sin que nadie sepa que está ahí. Cada cambio del archivo toma este
// lock, vuelve a leer el archivo y aplica SOLO su propio cambio.
//
// Es un archivo creado con O_EXCL (`wx`), lo único que Node trae y que funciona
// igual en Linux, macOS y Windows. Nunca se tiene durante una llamada al
// llavero (hasta 5 s cada una): solo mientras se lee y se escribe el archivo,
// que son milisegundos. Un lock de un proceso muerto se detecta por su pid, y
// uno de un proceso vivo pero colgado vence a los LOCK_STALE_MS: ninguno
// bloquea un login más que eso. Las lecturas no toman el lock: la escritura es
// un rename, así que nunca ven un archivo a medias.
export const LOCK_STALE_MS = 10_000;
const LOCK_POLL_MS = 15;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// Devuelve el contenido del lock si está vencido o es de un proceso muerto, o
// null si hay que esperar. Se compara el contenido antes de borrarlo, para no
// borrar el lock nuevo de otro proceso que llegó primero.
function staleLockContent(lockFile, deadlinePassed) {
  let content;
  let mtime;
  try {
    content = fs.readFileSync(lockFile, 'utf8');
    mtime = fs.statSync(lockFile).mtimeMs;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  if (deadlinePassed) return content;
  let info = null;
  try {
    info = JSON.parse(content);
  } catch {
    // Recién creado y todavía sin contenido: su edad la dice el mtime.
  }
  const at = Number(info?.at) || mtime;
  if (Date.now() - at > LOCK_STALE_MS) return content;
  if (info && !processAlive(Number(info.pid))) return content;
  return null;
}

function withFileLock(file, fn) {
  const lockFile = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const token = crypto.randomBytes(8).toString('hex');
  const deadline = Date.now() + LOCK_STALE_MS;
  for (;;) {
    try {
      fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now(), token }), { flag: 'wx', mode: 0o600 });
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const stale = staleLockContent(lockFile, Date.now() > deadline);
    if (stale !== null) {
      try {
        if (fs.readFileSync(lockFile, 'utf8') === stale) fs.rmSync(lockFile);
      } catch {
        // Otro proceso lo quitó primero: se reintenta.
      }
      continue;
    }
    sleepSync(LOCK_POLL_MS);
  }
  try {
    return fn();
  } finally {
    try {
      if (fs.readFileSync(lockFile, 'utf8').includes(token)) fs.rmSync(lockFile);
    } catch {
      // Ya no está: alguien lo dio por vencido.
    }
  }
}

// Aplica un cambio al archivo bajo el lock, sobre una lectura fresca.
// `change(values, exists)` devuelve las llaves a escribir, o null para no
// escribir nada. Se conserva cualquier línea ajena; una llave nuestra repetida a
// mano se colapsa en una sola, porque si no, vaciar dejaría viva la de abajo.
function mutate(file, change) {
  withFileLock(file, () => {
    const existing = readText(file);
    const values = change(existing == null ? {} : parse(existing), existing != null);
    if (!values || Object.keys(values).length === 0) return;
    const lines = existing == null ? [HEADER] : existing.replace(/\n$/, '').split('\n');
    const pending = new Map(Object.entries(values));
    const out = [];
    for (const line of lines) {
      const key = line.trim().split('=', 1)[0]?.trim();
      if (!(key in values)) {
        out.push(line);
      } else if (pending.has(key)) {
        out.push(`${key}=${quote(pending.get(key))}`);
        pending.delete(key);
      }
    }
    for (const [key, value] of pending) out.push(`${key}=${quote(value)}`);
    writeText(file, `${out.join('\n')}\n`);
  });
  invalidateCache(file);
}

function upsert(file, values) {
  mutate(file, () => values);
}

// ── El índice del llavero ─────────────────────────────────────────────────

function listOf(values, key) {
  return new Set(
    String(values?.[key] ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => SECRET_KEYS.includes(item))
  );
}

function joinList(set) {
  return SECRET_KEYS.filter((key) => set.has(key)).join(',');
}

// Las dos líneas del índice solo se escriben si cambian o si ya existían: una
// instalación sin llavero no gana líneas que no usa.
function indexUpdate(values, index, pendingDelete) {
  const update = {};
  const nextIndex = joinList(index);
  const nextPending = joinList(pendingDelete);
  if (KEYCHAIN_INDEX_KEY in (values ?? {}) || nextIndex) update[KEYCHAIN_INDEX_KEY] = nextIndex;
  if (KEYCHAIN_PENDING_KEY in (values ?? {}) || nextPending) update[KEYCHAIN_PENDING_KEY] = nextPending;
  return update;
}

// La instancia separa dos instalaciones en el mismo llavero (un data dir de
// prueba no pisa al de verdad): es un hash de la ruta real de la carpeta, así
// que el mismo archivo visto por un enlace simbólico es la misma instancia.
// A propósito NO sigue a una carpeta movida o copiada: si lo hiciera, cerrar
// sesión en una copia borraría la contraseña del original. Mover la carpeta es
// volver a iniciar sesión (docs/local-security.md).
export function keychainInstance(file = credentialFilePath()) {
  // Se resuelve el ancestro más cercano que exista, para que la instancia sea
  // la misma antes y después de crear la carpeta.
  const resolved = path.resolve(file);
  let existing = path.dirname(resolved);
  const rest = [path.basename(resolved)];
  for (;;) {
    try {
      existing = fs.realpathSync(existing);
      break;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) break;
      rest.unshift(path.basename(existing));
      existing = parent;
    }
  }
  return crypto.createHash('sha256').update(path.join(existing, ...rest)).digest('hex').slice(0, 16);
}

// ── Caché y estado del llavero en este proceso ────────────────────────────

// Leer el llavero lanza un proceso (secret-tool, security o PowerShell). La
// presencia (hasCredential y compañía) no lo lee, pero un re-login o una
// sincronización sí leen el secreto, a veces muchas veces seguidas. Por eso un valor leído
// se guarda en memoria hasta que pase una de dos cosas: el archivo cambia (toda
// escritura o borrado, de cualquier proceso de mikampus, reescribe el archivo)
// o pasan CACHE_TTL_MS, que es el techo para un cambio hecho por fuera de
// mikampus, en la app de llaveros del sistema.
export const CACHE_TTL_MS = 60_000;
// Tras una falla (bloqueado, sin servicio, sin respuesta) no se vuelve a
// intentar durante este tiempo: un llavero que tarda 5 s en fallar no puede
// costar 5 s por request.
export const FAILURE_BACKOFF_MS = 30_000;

const cache = new Map();
let lastFailure = null;
let lastSuccessAt = null;

function cacheKey(file, key) {
  return `${path.resolve(file)}\n${key}`;
}

function invalidateCache(file) {
  const prefix = `${path.resolve(file)}\n`;
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
}

function noteResult(result) {
  if (['ok', 'missing'].includes(result.state)) {
    lastSuccessAt = Date.now();
    lastFailure = null;
  } else if (result.state !== 'off') {
    lastFailure = { state: result.state, reason: result.reason ?? null, at: Date.now() };
  }
  return result;
}

function keychainBlocked(now = Date.now()) {
  if (keychainMode() === 'off') return 'off';
  if (!keychainBackend()) return 'unsupported';
  if (lastFailure && now - lastFailure.at < FAILURE_BACKOFF_MS) return lastFailure.state;
  return null;
}

/** Olvida la caché y las fallas recordadas. Para los tests y para `llavero`. */
export function resetKeychainMemory() {
  cache.clear();
  lastFailure = null;
  lastSuccessAt = null;
}

function readKeychainValue(file, stamp, key) {
  const id = cacheKey(file, key);
  const hit = cache.get(id);
  if (hit && hit.stamp === stamp && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const blocked = keychainBlocked();
  if (blocked) throw new KeychainUnreadableError(key, blocked, lastFailure?.reason ?? null);
  const result = noteResult(keychainGet(keychainInstance(file), key));
  // El índice dice "llavero" y el llavero dice "no está" (alguien la borró por
  // fuera): eso sí es no tener credencial.
  if (result.state === 'missing') {
    cache.set(id, { value: '', stamp, at: Date.now() });
    return '';
  }
  if (result.state !== 'ok') throw new KeychainUnreadableError(key, result.state, result.reason ?? null);
  cache.set(id, { value: result.value, stamp, at: Date.now() });
  return result.value;
}

/**
 * El secreto está guardado, pero el llavero no deja leerlo (bloqueado, sin
 * servicio, sin respuesta). NO es "no hay credencial": quien lo recibe nunca
 * cancela, borra, pausa por credencial, cierra la sesión ni reintenta un login.
 * Solo le dice al estudiante que desbloquee el llavero.
 */
export class KeychainUnreadableError extends Error {
  // `reason` es de la lista cerrada de keychain.js (REASONS): nunca texto de la
  // herramienta.
  constructor(key, state, reason = null) {
    const why =
      state === 'locked' || state === 'timeout'
        ? 'El llavero del sistema está bloqueado o no responde'
        : 'El llavero del sistema no está disponible en esta sesión';
    super(`${why}: desbloquea el llavero y vuelve a intentarlo. Tu credencial sigue guardada.`);
    this.name = 'KeychainUnreadableError';
    this.keychainUnreadable = true;
    this.key = key;
    this.state = state;
    this.reason = reason;
  }
}

function secretFrom(file, state, key) {
  if (!state) return '';
  const inFile = state.values[key] ?? '';
  if (inFile.trim()) return inFile;
  if (!listOf(state.values, KEYCHAIN_INDEX_KEY).has(key)) return '';
  return readKeychainValue(file, state.stamp, key);
}

// ¿Está guardado? Se decide por el archivo y el índice, sin leer el llavero:
// así un llavero bloqueado no parece "sin credencial", y el middleware no lanza
// un proceso por request.
function secretPresent(state, key) {
  if (!state) return false;
  if ((state.values[key] ?? '').trim()) return true;
  return listOf(state.values, KEYCHAIN_INDEX_KEY).has(key);
}

function userPresent(state) {
  return Boolean(state?.values[USER_KEY]?.trim());
}

/** Hay usuario y contraseña del portal guardados (sin leer el llavero). */
export function hasCredential(file = credentialFilePath()) {
  const state = readState(file);
  return userPresent(state) && secretPresent(state, PASSWORD_KEY);
}

/** Hay contraseña de la PVA guardada (sin leer el llavero). */
export function hasPvaPassword(file = credentialFilePath()) {
  const state = readState(file);
  return userPresent(state) && secretPresent(state, PVA_PASSWORD_KEY);
}

/** Hay token de la PVA guardado (sin leer el llavero). */
export function hasStoredPvaToken(file = credentialFilePath()) {
  return secretPresent(readState(file), PVA_TOKEN_KEY);
}

/** Hay marca de "la PVA rechazó esta contraseña" (sin leer el llavero). */
export function hasPvaAutolinkMark(file = credentialFilePath()) {
  return secretPresent(readState(file), PVA_AUTOLINK_KEY);
}

// Guarda en el llavero y lo vuelve a leer: un llavero que dice "ok" y guarda
// otra cosa es la forma más silenciosa de perder una contraseña.
//
// `mayHaveWritten` dice si pudo quedar algo escrito en el llavero aunque la
// operación fallara (se guardó y no se verificó, o la herramienta no respondió
// a mitad): eso hay que anotarlo para borrar, o queda una copia huérfana.
function storeVerified(file, key, value) {
  const instance = keychainInstance(file);
  const stored = noteResult(keychainSet(instance, key, value));
  if (stored.state !== 'ok') return { ...stored, mayHaveWritten: ['timeout', 'error'].includes(stored.state) };
  const back = noteResult(keychainGet(instance, key));
  if (back.state !== 'ok') return { ...back, mayHaveWritten: true };
  if (back.value !== value) return { state: 'error', reason: 'readback-mismatch', mayHaveWritten: true };
  return { state: 'ok' };
}

// Escribe secretos. Cada uno va al llavero si se puede; si el llavero falla, va
// al archivo, porque perder la credencial es peor que guardarla en claro, y
// `credentialInfo` dice que pasó.
//
// El llavero se llama primero, sin lock. Después, bajo el lock y sobre el
// archivo recién leído, se aplica solo el cambio de estas llaves: una escritura
// de otro proceso que pasó en medio sigue ahí.
function writeSecrets(file, secrets) {
  const results = new Map();
  for (const [key, value] of Object.entries(secrets)) {
    results.set(key, keychainBlocked() ? null : storeVerified(file, key, value));
  }
  let pendingAfter = 0;
  mutate(file, (values) => {
    const index = listOf(values, KEYCHAIN_INDEX_KEY);
    const pendingDelete = listOf(values, KEYCHAIN_PENDING_KEY);
    const update = {};
    for (const [key, value] of Object.entries(secrets)) {
      if (results.get(key)?.state === 'ok') {
        update[key] = '';
        index.add(key);
        pendingDelete.delete(key);
      } else {
        update[key] = value;
        // Lo que quedó en el llavero de antes, o lo que se alcanzó a escribir
        // sin verificar, ya no es la verdad: se borra.
        if (index.delete(key) || results.get(key)?.mayHaveWritten) pendingDelete.add(key);
      }
    }
    pendingAfter = pendingDelete.size;
    return { ...update, ...indexUpdate(values, index, pendingDelete) };
  });
  const stamp = stampOf(file);
  for (const [key, value] of Object.entries(secrets)) {
    if (results.get(key)?.state === 'ok') cache.set(cacheKey(file, key), { value, stamp, at: Date.now() });
  }
  if (pendingAfter) sweepPendingDeletes(file);
}

// Borra secretos de los dos lugares. Primero el archivo (vaciar la llave y
// sacarla del índice, en una sola escritura atómica); después el llavero.
//
// Las llaves que no están en el índice también se intentan borrar del llavero:
// una entrada pudo quedar ahí por una vía que el índice no vio (otra versión,
// una escritura interrumpida). Si el llavero está bloqueado o falla, quedan
// pendientes; si no hay servicio de llavero en esta sesión, no hay nada que
// anotar.
//
// Tres pasos, y solo el primero y el último tocan el archivo (bajo el lock):
// 1. vaciar las llaves y pasar al pendiente las que estaban en el índice;
// 2. borrarlas del llavero, sin lock;
// 3. quitar del pendiente las que se borraron, y anotar las que no.
function clearSecrets(file, keys) {
  mutate(file, (values, exists) => {
    if (!exists) return null;
    const index = listOf(values, KEYCHAIN_INDEX_KEY);
    const pendingDelete = listOf(values, KEYCHAIN_PENDING_KEY);
    const update = {};
    for (const key of keys) {
      update[key] = '';
      if (index.delete(key)) pendingDelete.add(key);
    }
    return { ...update, ...indexUpdate(values, index, pendingDelete) };
  });
  const outcomes = new Map(keys.map((key) => [key, tryKeychainDelete(file, key)]));
  mutate(file, (values, exists) => {
    const index = listOf(values, KEYCHAIN_INDEX_KEY);
    const pendingDelete = listOf(values, KEYCHAIN_PENDING_KEY);
    for (const [key, outcome] of outcomes) {
      if (outcome === 'done') pendingDelete.delete(key);
      // Si otro proceso la volvió a escribir mientras tanto, la copia del
      // llavero es la suya y ya no hay nada que borrar.
      else if (outcome === 'stuck' && !index.has(key)) pendingDelete.add(key);
    }
    if (!exists && pendingDelete.size === 0) return null;
    return indexUpdate(values, index, pendingDelete);
  });
  sweepPendingDeletes(file);
}

// 'done' si se borró o no había, 'stuck' si pudo haber algo y no se pudo
// borrar, 'none' si no hay llavero que preguntar.
function tryKeychainDelete(file, key) {
  if (keychainMode() === 'off' || !keychainBackend()) return 'none';
  const blocked = keychainBlocked();
  const state = blocked ?? noteResult(keychainDelete(keychainInstance(file), key)).state;
  if (['ok', 'missing'].includes(state)) return 'done';
  if (['unavailable', 'unsupported', 'off'].includes(state)) return 'none';
  return 'stuck';
}

// Reintenta borrar del llavero lo que quedó pendiente. Lo que no se pueda
// sigue anotado, y `mikampus llavero estado` lo enseña.
function sweepPendingDeletes(file) {
  const snapshot = listOf(readState(file)?.values, KEYCHAIN_PENDING_KEY);
  if (!snapshot.size || keychainBlocked()) return [...snapshot];
  const instance = keychainInstance(file);
  const done = [];
  for (const key of snapshot) {
    const result = noteResult(keychainDelete(instance, key));
    if (!['ok', 'missing'].includes(result.state)) break;
    done.push(key);
  }
  let remaining = [];
  mutate(file, (values) => {
    const index = listOf(values, KEYCHAIN_INDEX_KEY);
    const pendingDelete = listOf(values, KEYCHAIN_PENDING_KEY);
    for (const key of done) pendingDelete.delete(key);
    remaining = [...pendingDelete];
    return done.length ? indexUpdate(values, index, pendingDelete) : null;
  });
  return remaining;
}

// ── API pública (la misma de antes) ───────────────────────────────────────

export function ensureCredentialFile(file = credentialFilePath()) {
  if (readText(file) != null) return file;
  // Bajo el lock se vuelve a mirar: otro proceso pudo crearlo con contenido.
  mutate(file, (values, exists) =>
    exists
      ? null
      : {
          [USER_KEY]: '',
          [PASSWORD_KEY]: '',
          [PVA_PASSWORD_KEY]: '',
          [PVA_TOKEN_KEY]: '',
          [PVA_ACCESS_KEY_KEY]: '',
        }
  );
  return file;
}

export function readCredential(file = credentialFilePath()) {
  const state = readState(file);
  if (!state) return null;
  const username = state.values[USER_KEY]?.trim() ?? '';
  if (!username) return null;
  const password = secretFrom(file, state, PASSWORD_KEY);
  if (!password) return null;
  return { username, password };
}

export function writeCredential({ username, password }, file = credentialFilePath()) {
  const user = String(username ?? '').trim();
  if (!user || !password) throw new Error('Usuario y contraseña son obligatorios');
  upsert(file, { [USER_KEY]: user });
  writeSecrets(file, { [PASSWORD_KEY]: String(password) });
}

// Vaciar en vez de borrar el archivo: la persona sigue viendo dónde iría.
// Solo las llaves del portal: que PeopleSoft rechace su contraseña no dice nada
// de la de la PVA, y tumbar las dos fuentes por un rechazo de una sola es
// exactamente lo que no puede pasar. Cerrar sesión sí vacía todo, llamando
// también a deletePvaCredential.
export function deleteCredential(file = credentialFilePath()) {
  upsert(file, { [USER_KEY]: '' });
  clearSecrets(file, [PASSWORD_KEY]);
}

// ── PVA (Moodle) ───────────────────────────────────────────────────────────

// El usuario sale de la llave del portal: es la misma persona, y así no hay dos
// copias del nombre de usuario que puedan discrepar. La consecuencia, y es
// deliberada: vaciar la credencial del portal deja a la PVA sin con qué sacar
// un token nuevo, aunque el que ya tenga siga sirviendo. Volver a entrar al
// portal la devuelve a como estaba, porque su contraseña nunca se tocó.
export function readPvaCredential(file = credentialFilePath()) {
  const state = readState(file);
  if (!state) return null;
  const username = state.values[USER_KEY]?.trim() ?? '';
  if (!username) return null;
  const password = secretFrom(file, state, PVA_PASSWORD_KEY);
  if (!password) return null;
  return { username, password };
}

export function writePvaPassword(password, file = credentialFilePath()) {
  if (!password) throw new Error('La contraseña de la PVA es obligatoria');
  writeSecrets(file, { [PVA_PASSWORD_KEY]: String(password) });
}

export function readPvaToken(file = credentialFilePath()) {
  const state = readState(file);
  return secretFrom(file, state, PVA_TOKEN_KEY).trim() || null;
}

export function writePvaToken(token, file = credentialFilePath()) {
  if (!token) throw new Error('El token de la PVA es obligatorio');
  writeSecrets(file, { [PVA_TOKEN_KEY]: String(token) });
}

export function readPvaAccessKey(file = credentialFilePath()) {
  const state = readState(file);
  return secretFrom(file, state, PVA_ACCESS_KEY_KEY).trim() || null;
}

export function writePvaAccessKey(key, file = credentialFilePath()) {
  if (!key) throw new Error('La llave de acceso de la PVA es obligatoria');
  writeSecrets(file, { [PVA_ACCESS_KEY_KEY]: String(key) });
}

// El token murió (revocado, o cambió la contraseña de la PVA) pero la
// contraseña guardada puede seguir sirviendo: se tira solo el token y la
// próxima llamada saca uno nuevo.
export function forgetPvaToken(file = credentialFilePath()) {
  // La llave de acceso se va con el token: las dos salen de la misma sesión y
  // una llave vieja contra un token nuevo solo produce 403 silenciosos.
  clearSecrets(file, [PVA_TOKEN_KEY, PVA_ACCESS_KEY_KEY]);
}

// La PVA rechazó la contraseña, o se cerró sesión: fuera las dos llaves. El
// portal no se toca.
//
// La huella del rechazo también se va, y eso es a propósito: cerrar sesión y
// volver a entrar es el modo de pedir un intento nuevo. Si la contraseña de la
// PVA se cambió allá para que coincida con la del portal, esa es la única forma
// de decírselo a mikampus sin abrir una pantalla nueva.
export function deletePvaCredential(file = credentialFilePath()) {
  clearSecrets(file, [PVA_PASSWORD_KEY, PVA_TOKEN_KEY, PVA_ACCESS_KEY_KEY, PVA_AUTOLINK_KEY]);
}

// El intento automático con la contraseña del portal se hace UNA vez por
// contraseña: si la PVA la rechazó, repetirlo en cada login solo acerca el
// bloqueo por intentos. Cambiar la contraseña del portal cambia la huella y
// habilita un intento nuevo, que es justo cuando vale la pena reintentar.
export function pvaAutolinkRejected(file = credentialFilePath()) {
  const state = readState(file);
  return secretFrom(file, state, PVA_AUTOLINK_KEY).trim() || null;
}

export function markPvaAutolinkRejected(fingerprint, file = credentialFilePath()) {
  writeSecrets(file, { [PVA_AUTOLINK_KEY]: String(fingerprint) });
}

export function clearPvaAutolinkRejected(file = credentialFilePath()) {
  clearSecrets(file, [PVA_AUTOLINK_KEY]);
}

/**
 * Borra todos los secretos de los dos lugares y el usuario. Es "borrar todo":
 * devuelve las llaves que el llavero no dejó borrar, que siguen anotadas en el
 * archivo para un reintento.
 */
export function eraseAllSecrets(file = credentialFilePath()) {
  // Sin archivo igual se prueba el llavero: puede quedar algo de una
  // instalación cuyo archivo ya se borró. Si algo no se deja borrar, el
  // archivo se crea solo para anotarlo.
  mutate(file, (values, exists) => (exists ? { [USER_KEY]: '' } : null));
  clearSecrets(file, SECRET_KEYS);
  if (readText(file) == null) return [];
  return [...listOf(readState(file)?.values, KEYCHAIN_PENDING_KEY)];
}

// ── Dónde vive cada cosa ──────────────────────────────────────────────────

/** El llavero visto desde este proceso, sin tocarlo. */
export function keychainStatus() {
  const mode = keychainMode();
  const backend = keychainBackend();
  let state = 'unknown';
  if (mode === 'off') state = 'off';
  else if (!backend) state = 'unsupported';
  else if (lastFailure) state = lastFailure.state;
  else if (lastSuccessAt) state = 'available';
  return {
    mode,
    backend,
    state,
    // Una razón de la lista cerrada de keychain.js, nunca el stderr.
    reason: lastFailure?.reason ?? null,
    checkedAt: lastFailure ? new Date(lastFailure.at).toISOString() : lastSuccessAt ? new Date(lastSuccessAt).toISOString() : null,
  };
}

/**
 * Dónde vive cada secreto, sin leer ninguno: `file`, `keychain` o `empty`, y
 * cuáles esperan ser borrados del llavero.
 */
export function credentialLocations(file = credentialFilePath()) {
  const state = readState(file);
  const index = listOf(state?.values, KEYCHAIN_INDEX_KEY);
  const locations = {};
  for (const key of SECRET_KEYS) {
    if ((state?.values[key] ?? '').trim()) locations[key] = 'file';
    else if (index.has(key)) locations[key] = 'keychain';
    else locations[key] = 'empty';
  }
  return { locations, pendingDelete: [...listOf(state?.values, KEYCHAIN_PENDING_KEY)] };
}

/**
 * El resumen que la UI muestra en Ajustes: `keychain` si todos los secretos
 * guardados están en el llavero, `file` si todos están en el archivo, `mixed`
 * si hay de los dos, `empty` si no hay ninguno.
 */
export function credentialStoreInfo(file = credentialFilePath()) {
  const { locations, pendingDelete } = credentialLocations(file);
  const used = Object.values(locations).filter((where) => where !== 'empty');
  let store = 'empty';
  if (used.length) store = used.every((where) => where === 'keychain') ? 'keychain' : used.every((where) => where === 'file') ? 'file' : 'mixed';
  return { store, path: file, keychain: keychainStatus(), pendingDelete };
}

// Lo que la UI puede mostrar: quién está guardado, en qué archivo y en qué
// lugar viven sus secretos. Nunca la contraseña.
// Sin leer el llavero: el estado se pide seguido y no puede fallar ni tardar
// porque el llavero esté bloqueado.
export function credentialInfo(file = credentialFilePath()) {
  if (!hasCredential(file)) return null;
  const username = readState(file).values[USER_KEY].trim();
  const { store, keychain } = credentialStoreInfo(file);
  return { username, path: file, store, keychain: { backend: keychain.backend, state: keychain.state } };
}

/**
 * `mikampus llavero mover`: pasa al llavero cada secreto que todavía está en el
 * archivo. Cada uno se escribe, se vuelve a leer y se compara; solo si TODOS
 * salen bien se vacían del archivo, en una sola escritura. Ante cualquier falla
 * el archivo queda como estaba, y lo que se alcanzó a escribir en el llavero se
 * borra.
 */
export function moveSecretsToKeychain(file = credentialFilePath()) {
  const state = readState(file);
  if (!state) return { ok: false, state: 'empty', moved: [], reason: null };
  if (keychainMode() === 'off') return { ok: false, state: 'off', moved: [], reason: 'keychain-off' };
  if (!keychainBackend()) return { ok: false, state: 'unsupported', moved: [], reason: 'no-backend' };
  const candidates = SECRET_KEYS.filter((key) => (state.values[key] ?? '').trim());
  const written = [];
  // Deshace lo escrito. Lo que el llavero no deje borrar queda anotado como
  // pendiente (la única línea del archivo que se toca: los secretos quedan como
  // estaban) y se reintenta en el próximo borrado.
  const rollback = (keys) => {
    const instance = keychainInstance(file);
    const stuck = keys.filter((key) => !['ok', 'missing'].includes(noteResult(keychainDelete(instance, key)).state));
    if (stuck.length === 0) return;
    mutate(file, (values) => {
      const index = listOf(values, KEYCHAIN_INDEX_KEY);
      const pendingDelete = listOf(values, KEYCHAIN_PENDING_KEY);
      for (const key of stuck) if (!index.has(key)) pendingDelete.add(key);
      return indexUpdate(values, index, pendingDelete);
    });
  };
  for (const key of candidates) {
    const result = storeVerified(file, key, state.values[key]);
    if (result.state !== 'ok') {
      // La que falló también, si pudo quedar escrita aunque no se verificara.
      rollback(result.mayHaveWritten ? [...written, key] : written);
      return { ok: false, state: result.state, failedKey: key, moved: [], reason: result.reason ?? null };
    }
    written.push(key);
  }
  // Se vacía del archivo, bajo el lock y sobre una lectura fresca, solo lo que
  // sigue valiendo lo mismo que se copió. Si otro proceso cambió una llave
  // mientras tanto, esa no se toca: la copia que dejó mover en el llavero queda
  // pendiente de borrar, salvo que el otro proceso la haya indexado (entonces
  // la entrada es la suya, y se avisa para verificarla).
  const moved = [];
  const conflicts = [];
  mutate(file, (values) => {
    const index = listOf(values, KEYCHAIN_INDEX_KEY);
    const pendingDelete = listOf(values, KEYCHAIN_PENDING_KEY);
    const update = {};
    for (const key of candidates) {
      if ((values[key] ?? '') === state.values[key]) {
        update[key] = '';
        index.add(key);
        pendingDelete.delete(key);
        moved.push(key);
      } else if (index.has(key)) {
        conflicts.push(key);
      } else {
        pendingDelete.add(key);
      }
    }
    return candidates.length ? { ...update, ...indexUpdate(values, index, pendingDelete) } : null;
  });
  const pending = sweepPendingDeletes(file);
  return { ok: true, state: 'ok', moved, conflicts, pendingDelete: pending };
}

/**
 * `mikampus llavero estado`: además de dónde vive cada secreto, comprueba que
 * los que dicen estar en el llavero de verdad estén. Lee el valor para saberlo,
 * pero no lo devuelve.
 */
export function verifyKeychainSecrets(file = credentialFilePath()) {
  const { locations, pendingDelete } = credentialLocations(file);
  const checks = {};
  for (const [key, where] of Object.entries(locations)) {
    if (where !== 'keychain') continue;
    const result = noteResult(keychainGet(keychainInstance(file), key));
    checks[key] = result.state === 'ok' ? 'present' : result.state;
  }
  return { locations, checks, pendingDelete, keychain: keychainStatus() };
}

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

// Reescribe el archivo conservando cualquier línea ajena a las llaves que se
// cambian. Una llave nuestra repetida a mano se colapsa en una sola: si no,
// vaciar dejaría viva la copia de abajo.
function upsert(file, values) {
  const existing = readText(file);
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
  invalidateCache(file);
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
// prueba no pisa al de verdad): es un hash de la ruta del archivo.
export function keychainInstance(file = credentialFilePath()) {
  return crypto.createHash('sha256').update(path.resolve(file)).digest('hex').slice(0, 16);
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
    lastFailure = { state: result.state, detail: result.detail ?? null, at: Date.now() };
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
  if (blocked) throw new KeychainUnreadableError(key, blocked, lastFailure?.detail ?? null);
  const result = noteResult(keychainGet(keychainInstance(file), key));
  // El índice dice "llavero" y el llavero dice "no está" (alguien la borró por
  // fuera): eso sí es no tener credencial.
  if (result.state === 'missing') {
    cache.set(id, { value: '', stamp, at: Date.now() });
    return '';
  }
  if (result.state !== 'ok') throw new KeychainUnreadableError(key, result.state, result.detail ?? null);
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
  constructor(key, state, detail = null) {
    const why =
      state === 'locked' || state === 'timeout'
        ? 'El llavero del sistema está bloqueado o no responde'
        : 'El llavero del sistema no está disponible en esta sesión';
    super(`${why}: desbloquea el llavero y vuelve a intentarlo. Tu credencial sigue guardada.`);
    this.name = 'KeychainUnreadableError';
    this.keychainUnreadable = true;
    this.key = key;
    this.state = state;
    this.detail = detail;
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
  if (back.value !== value) return { state: 'error', detail: 'el llavero devolvió otro valor al leerlo', mayHaveWritten: true };
  return { state: 'ok' };
}

// Escribe secretos. Cada uno va al llavero si se puede; si el llavero falla, va
// al archivo, porque perder la credencial es peor que guardarla en claro, y
// `credentialInfo` dice que pasó.
function writeSecrets(file, secrets) {
  const state = readState(file);
  const index = listOf(state?.values, KEYCHAIN_INDEX_KEY);
  const pendingDelete = listOf(state?.values, KEYCHAIN_PENDING_KEY);
  const update = {};
  const stored = new Map();
  for (const [key, value] of Object.entries(secrets)) {
    const result = keychainBlocked() ? null : storeVerified(file, key, value);
    if (result?.state === 'ok') {
      update[key] = '';
      index.add(key);
      pendingDelete.delete(key);
      stored.set(key, value);
    } else {
      update[key] = value;
      // Lo que quedó en el llavero de antes, o lo que se alcanzó a escribir
      // sin verificar, ya no es la verdad: se borra.
      if (index.delete(key) || result?.mayHaveWritten) pendingDelete.add(key);
    }
  }
  upsert(file, { ...update, ...indexUpdate(state?.values, index, pendingDelete) });
  const stamp = stampOf(file);
  for (const [key, value] of stored) cache.set(cacheKey(file, key), { value, stamp, at: Date.now() });
  if (pendingDelete.size) sweepPendingDeletes(file);
}

// Borra secretos de los dos lugares. Primero el archivo (vaciar la llave y
// sacarla del índice, en una sola escritura atómica); después el llavero.
//
// Las llaves que no están en el índice también se intentan borrar del llavero:
// una entrada pudo quedar ahí por una vía que el índice no vio (otra versión,
// una escritura interrumpida). Si el llavero está bloqueado o falla, quedan
// pendientes; si no hay servicio de llavero en esta sesión, no hay nada que
// anotar.
function clearSecrets(file, keys) {
  const state = readState(file);
  const index = listOf(state?.values, KEYCHAIN_INDEX_KEY);
  const pendingDelete = listOf(state?.values, KEYCHAIN_PENDING_KEY);
  const update = {};
  for (const key of keys) {
    update[key] = '';
    if (index.delete(key)) pendingDelete.add(key);
  }
  for (const key of keys) {
    if (pendingDelete.has(key)) continue;
    const outcome = tryKeychainDelete(file, key);
    if (outcome === 'stuck') pendingDelete.add(key);
  }
  if (state || pendingDelete.size) upsert(file, { ...update, ...indexUpdate(state?.values, index, pendingDelete) });
  if (pendingDelete.size) sweepPendingDeletes(file);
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
  const state = readState(file);
  const pendingDelete = listOf(state?.values, KEYCHAIN_PENDING_KEY);
  if (!pendingDelete.size || keychainBlocked()) return [...pendingDelete];
  const instance = keychainInstance(file);
  for (const key of [...pendingDelete]) {
    const result = noteResult(keychainDelete(instance, key));
    if (['ok', 'missing'].includes(result.state)) pendingDelete.delete(key);
    else break;
  }
  const index = listOf(state.values, KEYCHAIN_INDEX_KEY);
  upsert(file, indexUpdate(state.values, index, pendingDelete));
  return [...pendingDelete];
}

// ── API pública (la misma de antes) ───────────────────────────────────────

export function ensureCredentialFile(file = credentialFilePath()) {
  if (readText(file) != null) return file;
  upsert(file, {
    [USER_KEY]: '',
    [PASSWORD_KEY]: '',
    [PVA_PASSWORD_KEY]: '',
    [PVA_TOKEN_KEY]: '',
    [PVA_ACCESS_KEY_KEY]: '',
  });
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
  if (readText(file) != null) upsert(file, { [USER_KEY]: '' });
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
    detail: lastFailure?.detail ?? null,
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
  if (!state) return { ok: false, state: 'empty', moved: [], reason: 'no hay archivo de credenciales' };
  if (keychainMode() === 'off') return { ok: false, state: 'off', moved: [], reason: 'MIKAMPUS_KEYCHAIN=off' };
  if (!keychainBackend()) return { ok: false, state: 'unsupported', moved: [], reason: 'este sistema no tiene llavero compatible' };
  const candidates = SECRET_KEYS.filter((key) => (state.values[key] ?? '').trim());
  const written = [];
  // Deshace lo escrito. Lo que el llavero no deje borrar queda anotado como
  // pendiente (la única línea del archivo que se toca: los secretos quedan como
  // estaban) y se reintenta en el próximo borrado.
  const rollback = (keys) => {
    const instance = keychainInstance(file);
    const stuck = keys.filter((key) => !['ok', 'missing'].includes(noteResult(keychainDelete(instance, key)).state));
    if (stuck.length === 0) return;
    const current = readState(file);
    const pendingDelete = listOf(current?.values, KEYCHAIN_PENDING_KEY);
    for (const key of stuck) pendingDelete.add(key);
    upsert(file, indexUpdate(current?.values, listOf(current?.values, KEYCHAIN_INDEX_KEY), pendingDelete));
  };
  for (const key of candidates) {
    const result = storeVerified(file, key, state.values[key]);
    if (result.state !== 'ok') {
      // La que falló también, si pudo quedar escrita aunque no se verificara.
      rollback(result.mayHaveWritten ? [...written, key] : written);
      return { ok: false, state: result.state, failedKey: key, moved: [], reason: result.detail ?? null };
    }
    written.push(key);
  }
  // Si el archivo cambió mientras se copiaba (otro proceso escribió), no se
  // vacía nada: se vaciaría un valor que no es el que se verificó.
  if (stampOf(file) !== state.stamp) {
    rollback(written);
    return { ok: false, state: 'changed', moved: [], reason: 'el archivo cambió mientras se movía; repítelo' };
  }
  const index = listOf(state.values, KEYCHAIN_INDEX_KEY);
  const pendingDelete = listOf(state.values, KEYCHAIN_PENDING_KEY);
  const update = {};
  for (const key of candidates) {
    update[key] = '';
    index.add(key);
    pendingDelete.delete(key);
  }
  if (candidates.length || pendingDelete.size !== listOf(state.values, KEYCHAIN_PENDING_KEY).size) {
    upsert(file, { ...update, ...indexUpdate(state.values, index, pendingDelete) });
  }
  const pending = sweepPendingDeletes(file);
  return { ok: true, state: 'ok', moved: candidates, pendingDelete: pending };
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

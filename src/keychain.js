import { spawnSync } from 'node:child_process';

// El llavero del sistema, a través de la herramienta que el sistema ya trae:
// `secret-tool` (Secret Service de freedesktop) en Linux, `security` en macOS y
// el PasswordVault de Windows a través de PowerShell. Sin dependencias nuevas.
//
// Cuatro reglas que no se negocian:
//
// 1. El secreto nunca viaja en argv, en una variable de entorno ni en un log.
//    argv lo ve cualquier proceso del equipo en `ps`; el entorno lo heredan los
//    hijos. Viaja por stdin, y de vuelta por stdout.
// 2. Toda llamada tiene un timeout. Un llavero bloqueado puede abrir un diálogo
//    para desbloquearse y quedarse esperando a alguien que no está (un servicio
//    de systemd a las 3 de la mañana). Esperar para siempre no es una opción.
// 3. Cada falla tiene nombre. Quien llama decide qué hacer con `locked`,
//    `unavailable` o `timeout`; nunca recibe un error genérico ni una excepción.
// 4. Lo que la herramienta escribe en stderr se usa para clasificar la falla y
//    se descarta. Una herramienta indiscreta podría repetir ahí lo que recibió
//    por stdin, o sea el secreto: por eso hacia afuera solo sale una razón de
//    una lista cerrada (REASONS), nunca texto de la herramienta.
//
// Estados que devuelve cada operación:
//   ok          la operación se hizo (y `value` trae el secreto, si era lectura)
//   missing     el llavero respondió, pero no tiene esa entrada
//   locked      el llavero existe y está bloqueado
//   unavailable no hay servicio de llavero en esta sesión (un servidor sin
//               escritorio, o sin bus de sesión)
//   unsupported este sistema no tiene la herramienta
//   timeout     la herramienta no respondió a tiempo (casi siempre: esperando
//               que alguien desbloquee)
//   error       cualquier otra cosa; `reason` dice cuál, de la lista cerrada

export const KEYCHAIN_SERVICE = 'mikampus';
export const KEYCHAIN_TIMEOUT_MS = 5000;

/** Las únicas razones que una falla puede llevar hacia afuera. */
export const REASONS = Object.freeze({
  'keychain-off': 'MIKAMPUS_KEYCHAIN=off',
  'no-backend': 'este sistema no tiene un llavero conocido',
  'tool-missing': 'la herramienta del llavero no está instalada',
  'tool-timeout': 'la herramienta del llavero no respondió a tiempo',
  'tool-killed': 'la herramienta del llavero terminó por una señal',
  'spawn-failed': 'no se pudo lanzar la herramienta del llavero',
  'collection-locked': 'el llavero está bloqueado',
  'entry-locked': 'la entrada existe pero el llavero está bloqueado',
  'no-secret-service': 'no hay servicio de llavero en esta sesión',
  'foreign-format': 'la entrada del llavero no tiene el formato de mikampus',
  'not-accepted': 'el llavero no aceptó la entrada',
  'readback-mismatch': 'el llavero devolvió otro valor al leerlo',
  'tool-error': 'la herramienta del llavero falló',
});

const DEFAULT_REASON = {
  off: 'keychain-off',
  unsupported: 'no-backend',
  locked: 'collection-locked',
  unavailable: 'no-secret-service',
  timeout: 'tool-timeout',
  error: 'tool-error',
};

/** `off` si el entorno lo apaga; `auto` en cualquier otro caso. */
export function keychainMode(env = process.env) {
  return String(env.MIKAMPUS_KEYCHAIN ?? '').trim().toLowerCase() === 'off' ? 'off' : 'auto';
}

/** La herramienta que se usaría en esta plataforma, o null si no hay. */
export function keychainBackend(platform = process.platform) {
  if (platform === 'linux' || platform === 'freebsd' || platform === 'openbsd') return 'secret-tool';
  if (platform === 'darwin') return 'security';
  if (platform === 'win32') return 'powershell';
  return null;
}

function fail(state, reason = DEFAULT_REASON[state]) {
  return { state, reason };
}

function run(command, args, { input = '', env, timeoutMs }) {
  const result = spawnSync(command, args, {
    input,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  if (result.error) {
    if (result.error.code === 'ENOENT') return { failure: fail('unsupported', 'tool-missing') };
    if (result.error.code === 'ETIMEDOUT') return { failure: fail('timeout', 'tool-timeout') };
    return { failure: fail('error', 'spawn-failed') };
  }
  if (result.signal) return { failure: fail('timeout', 'tool-killed') };
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

// ── Linux: secret-tool ────────────────────────────────────────────────────

// secret-tool sale con 1 tanto si la entrada no existe como si el servicio
// falló; lo que los separa es stderr: vacío significa "no está" (o bloqueado
// sin pantalla, ver silentFailure).
function classifySecretTool(stderr) {
  const text = stderr.toLowerCase();
  if (/locked|is locked|unlock|dismissed/.test(text)) return fail('locked');
  if (/dbus|d-bus|org\.freedesktop\.secrets|was not provided|no such interface|autolaunch|session bus|cannot connect/.test(text)) {
    return fail('unavailable');
  }
  return fail('error');
}

function secretToolAttributes(instance, account) {
  return ['service', KEYCHAIN_SERVICE, 'instance', instance, 'account', account];
}

// Medido con el secret-tool real en un dbus-run-session aislado (22 Dec 2026):
// sin pantalla para el diálogo de desbloqueo, `lookup` y `clear` sobre una
// colección bloqueada salen con 1 y stderr VACÍO, exactamente como "no está".
// `search` sí separa los dos casos: lista la entrada (sin el secreto, y con
// "Cannot get secret of a locked object" en stderr) si existe, y nada si no.
// Solo se pregunta cuando la respuesta parece "no está"; si la entrada estaba
// desbloqueada, lo que search escriba en stdout se descarta sin mirarlo.
function silentFailure(instance, account, options) {
  const out = run('secret-tool', ['search', ...secretToolAttributes(instance, account)], options);
  if (out.failure) return out.failure;
  return /^\[/m.test(out.stdout) ? fail('locked', 'entry-locked') : { state: 'missing' };
}

const secretTool = {
  get(instance, account, options) {
    const out = run('secret-tool', ['lookup', ...secretToolAttributes(instance, account)], options);
    if (out.failure) return out.failure;
    if (out.code === 0) return { state: 'ok', value: out.stdout.replace(/\n$/, '') };
    if (!out.stderr.trim()) return silentFailure(instance, account, options);
    return classifySecretTool(out.stderr);
  },
  set(instance, account, value, options) {
    const label = `${KEYCHAIN_SERVICE}: ${account}`;
    const out = run('secret-tool', ['store', `--label=${label}`, ...secretToolAttributes(instance, account)], { ...options, input: value });
    if (out.failure) return out.failure;
    if (out.code === 0) return { state: 'ok' };
    return classifySecretTool(out.stderr);
  },
  delete(instance, account, options) {
    const out = run('secret-tool', ['clear', ...secretToolAttributes(instance, account)], options);
    if (out.failure) return out.failure;
    // Para quien llama, borrar algo que no existe es éxito.
    if (out.code === 0) return { state: 'ok' };
    if (!out.stderr.trim()) return silentFailure(instance, account, options);
    return classifySecretTool(out.stderr);
  },
};

// ── macOS: security ───────────────────────────────────────────────────────

// `security add-generic-password -w <clave>` pondría la clave en argv. El modo
// interactivo (`security -i`) lee los comandos por stdin, y `-X` recibe la
// clave en hexadecimal, así que no hay comillas que escapar. Lo guardado es la
// clave en base64 con un prefijo: `find-generic-password -w` devuelve en hex lo
// que no es ASCII imprimible, y así la vuelta es siempre la misma.
const MAC_PREFIX = 'b64:';

function macService(instance) {
  return `${KEYCHAIN_SERVICE}:${instance}`;
}

// 44 es errSecItemNotFound; 36 y 51 son errSecInteractionNotAllowed y
// errSecAuthFailed, que es lo que un llavero bloqueado sin pantalla contesta.
function classifySecurity(code, stderr) {
  const text = stderr.toLowerCase();
  if (code === 44 || /could not be found/.test(text)) return { state: 'missing' };
  if (code === 36 || code === 51 || /interaction is not allowed|locked|user canceled/.test(text)) return fail('locked');
  return fail('error');
}

function macArgsSafe(value) {
  // Servicio y cuenta los arma mikampus (hex y mayúsculas con guion bajo): nada
  // que el parser de `security -i` pueda partir. Igual se verifica.
  if (!/^[A-Za-z0-9_:.-]+$/.test(value)) throw new Error('Nombre de entrada de llavero inválido');
  return value;
}

const security = {
  get(instance, account, options) {
    const out = run('security', ['find-generic-password', '-s', macService(instance), '-a', account, '-w'], options);
    if (out.failure) return out.failure;
    if (out.code !== 0) return classifySecurity(out.code, out.stderr);
    const raw = out.stdout.replace(/\n$/, '');
    if (!raw.startsWith(MAC_PREFIX)) return fail('error', 'foreign-format');
    return { state: 'ok', value: Buffer.from(raw.slice(MAC_PREFIX.length), 'base64').toString('utf8') };
  },
  set(instance, account, value, options) {
    const data = Buffer.from(MAC_PREFIX + Buffer.from(value, 'utf8').toString('base64'), 'utf8').toString('hex');
    const line = `add-generic-password -U -s ${macArgsSafe(macService(instance))} -a ${macArgsSafe(account)} -l ${macArgsSafe(`${KEYCHAIN_SERVICE}:${account}`)} -X ${data}\n`;
    const out = run('security', ['-i'], { ...options, input: line });
    if (out.failure) return out.failure;
    // En modo interactivo el código de salida no siempre refleja el comando:
    // un error queda escrito en stderr.
    if (out.code === 0 && !out.stderr.trim()) return { state: 'ok' };
    const result = classifySecurity(out.code, out.stderr);
    return result.state === 'missing' ? fail('error', 'not-accepted') : result;
  },
  delete(instance, account, options) {
    const out = run('security', ['delete-generic-password', '-s', macService(instance), '-a', account], options);
    if (out.failure) return out.failure;
    if (out.code === 0) return { state: 'ok' };
    return classifySecurity(out.code, out.stderr);
  },
};

// ── Windows: PasswordVault por PowerShell ─────────────────────────────────

// El script va en -EncodedCommand (código, nunca el secreto) y el secreto
// entra por stdin en base64. La salida también vuelve en base64, para que la
// codificación de la consola no toque la clave. Sin probar en un Windows real
// todavía: ver docs/local-security.md.
const PS_PRELUDE = [
  '$ErrorActionPreference = "Stop"',
  '[void][Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]',
  '$vault = New-Object Windows.Security.Credentials.PasswordVault',
  '$data = [Console]::In.ReadToEnd().Trim()',
  '$req = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($data)) | ConvertFrom-Json',
  'function Find-Entry { try { $c = $vault.Retrieve($req.resource, $req.account); $c.RetrievePassword(); return $c } catch { if ($_.Exception.HResult -eq -2147023728) { return $null } throw } }',
].join('\n');

const PS_SCRIPTS = {
  get: `${PS_PRELUDE}\n$c = Find-Entry\nif ($null -eq $c) { exit 44 }\n[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($c.Password)))`,
  set: `${PS_PRELUDE}\n$secret = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($req.secret))\n$old = Find-Entry\nif ($null -ne $old) { $vault.Remove($old) }\n$vault.Add((New-Object Windows.Security.Credentials.PasswordCredential($req.resource, $req.account, $secret)))`,
  delete: `${PS_PRELUDE}\n$c = Find-Entry\nif ($null -eq $c) { exit 44 }\n$vault.Remove($c)`,
};

function powershellRun(kind, request, options) {
  const encoded = Buffer.from(PS_SCRIPTS[kind], 'utf16le').toString('base64');
  const input = Buffer.from(JSON.stringify(request), 'utf8').toString('base64');
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { ...options, input });
}

function classifyPowershell(out) {
  if (out.code === 44) return { state: 'missing' };
  const text = out.stderr.toLowerCase();
  if (/windows\.security\.credentials|unable to find type|typenotfound/.test(text)) return fail('unavailable');
  return fail('error');
}

const powershell = {
  get(instance, account, options) {
    const out = powershellRun('get', { resource: macService(instance), account }, options);
    if (out.failure) return out.failure;
    if (out.code === 0) return { state: 'ok', value: Buffer.from(out.stdout.trim(), 'base64').toString('utf8') };
    return classifyPowershell(out);
  },
  set(instance, account, value, options) {
    const secret = Buffer.from(value, 'utf8').toString('base64');
    const out = powershellRun('set', { resource: macService(instance), account, secret }, options);
    if (out.failure) return out.failure;
    if (out.code === 0) return { state: 'ok' };
    const result = classifyPowershell(out);
    return result.state === 'missing' ? fail('error', 'not-accepted') : result;
  },
  delete(instance, account, options) {
    const out = powershellRun('delete', { resource: macService(instance), account }, options);
    if (out.failure) return out.failure;
    if (out.code === 0) return { state: 'ok' };
    return classifyPowershell(out);
  },
};

const BACKENDS = { 'secret-tool': secretTool, security, powershell };

function resolve({ platform = process.platform, env = process.env, timeoutMs = KEYCHAIN_TIMEOUT_MS } = {}) {
  if (keychainMode(env) === 'off') return { failure: fail('off') };
  const name = keychainBackend(platform);
  if (!name) return { failure: fail('unsupported') };
  return { backend: BACKENDS[name], options: { env, timeoutMs } };
}

function guardName(instance, account) {
  if (!/^[a-f0-9]{8,64}$/.test(instance)) throw new Error('instancia de llavero inválida');
  if (!/^[A-Z0-9_]{1,64}$/.test(account)) throw new Error('cuenta de llavero inválida');
}

// La última puerta: hacia afuera sale el estado, el valor si era una lectura
// exitosa, y una razón de la lista cerrada. Nada más, venga de donde venga.
function seal(result) {
  if (result.state === 'ok') return 'value' in result ? { state: 'ok', value: result.value } : { state: 'ok' };
  if (result.state === 'missing') return { state: 'missing' };
  const reason = Object.hasOwn(REASONS, result.reason) ? result.reason : (DEFAULT_REASON[result.state] ?? 'tool-error');
  return { state: result.state, reason };
}

/** Lee un secreto. Nunca lanza por una falla del llavero: devuelve su estado. */
export function keychainGet(instance, account, options) {
  guardName(instance, account);
  const { backend, options: runOptions, failure } = resolve(options);
  return seal(failure ?? backend.get(instance, account, runOptions));
}

/** Guarda un secreto (reemplaza el anterior). El valor entra por stdin. */
export function keychainSet(instance, account, value, options) {
  guardName(instance, account);
  if (typeof value !== 'string' || value === '') throw new Error('el llavero no guarda valores vacíos');
  const { backend, options: runOptions, failure } = resolve(options);
  return seal(failure ?? backend.set(instance, account, value, runOptions));
}

/** Borra un secreto. Borrar lo que no existe devuelve `missing`, que es éxito. */
export function keychainDelete(instance, account, options) {
  guardName(instance, account);
  const { backend, options: runOptions, failure } = resolve(options);
  return seal(failure ?? backend.delete(instance, account, runOptions));
}

/** Mensaje en español para cada estado, para la UI y la CLI. */
export function keychainStateLabel(state) {
  return (
    {
      ok: 'disponible',
      available: 'disponible',
      missing: 'disponible',
      locked: 'bloqueado',
      unavailable: 'no hay llavero en esta sesión',
      unsupported: 'este sistema no tiene llavero compatible',
      timeout: 'no respondió a tiempo (puede estar esperando que lo desbloquees)',
      off: 'apagado con MIKAMPUS_KEYCHAIN=off',
      unknown: 'sin usar todavía',
      error: 'falló',
    }[state] ?? state
  );
}

/** Mensaje en español para una razón de la lista cerrada. */
export function keychainReasonLabel(reason) {
  return REASONS[reason] ?? null;
}

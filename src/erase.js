import fs from 'node:fs';
import path from 'node:path';
import { dataPaths } from './paths.js';
import { diagnosticsDir } from './diagnostics.js';
import { eraseAllSecrets, SECRET_LABELS } from './credentialStore.js';
import { teamsStatePath } from './teams/session.js';

/**
 * El borrado terminó todo lo demás, pero el llavero no soltó estos secretos.
 * Se lanza AL FINAL para que quien llama (la web, la CLI) no diga "listo": el
 * mensaje nombra qué quedó y qué hacer.
 */
export class SecretsNotErasedError extends Error {
  constructor(pending, removed) {
    super(
      `El llavero del sistema no dejó borrar: ${pending.map((key) => SECRET_LABELS[key] ?? key).join(', ')}. ` +
        'Lo demás se borró. Desbloquea el llavero y corre `mikampus llavero mover` para reintentarlo.'
    );
    this.name = 'SecretsNotErasedError';
    this.secretsNotErased = true;
    this.pending = pending;
    this.removed = removed;
  }
}

// Salir tiene que ser tan claro como entrar (Fase 4 §9). "Borrar mis datos" no
// puede significar "borré la tabla y dejé la contraseña en el keychain, las
// copias en el disco y las capturas del portal en diagnostics". Este módulo
// enumera TODO lo que la instalación escribió, para poder mostrarlo antes de
// borrar y para que el borrado no dependa de acordarse de cada ruta.

function sizeOf(target) {
  let bytes = 0;
  const stack = [target];
  while (stack.length > 0) {
    const current = stack.pop();
    let stats;
    try {
      stats = fs.statSync(current);
    } catch {
      continue;
    }
    if (stats.isDirectory()) {
      for (const entry of fs.readdirSync(current)) stack.push(path.join(current, entry));
    } else {
      bytes += stats.size;
    }
  }
  return bytes;
}

/**
 * Todo lo borrable, con su propósito. `keepable` marca lo que una desinstalación
 * puede preservar si el usuario lo pide (sus copias). `runtimeSafe` marca lo que
 * se puede borrar con el agente vivo: la base abierta y el runtime del proceso
 * no lo son, y por eso el borrado desde la UI limpia filas mientras que el de la
 * CLI (que primero detiene el agente) borra los archivos.
 */
export function eraseTargets(env = process.env) {
  const paths = dataPaths(env);
  const items = [
    { id: 'db', label: 'Base de datos local', path: paths.db, purpose: 'Notas, horario, avance, planes e historial' },
    { id: 'db-wal', label: 'Journal WAL', path: `${paths.db}-wal`, purpose: 'Escrituras pendientes de la base' },
    { id: 'db-shm', label: 'Memoria compartida SQLite', path: `${paths.db}-shm`, purpose: 'Índice del WAL' },
    { id: 'credentials', label: 'Archivo de credencial', path: paths.credentials, purpose: 'Usuario, índice del llavero y, donde no hay llavero, las contraseñas y el token de la PVA en claro' },
    { id: 'teams', label: 'Sesión de Teams', path: teamsStatePath(env), purpose: 'Cookies de tu cuenta de Microsoft, con las que mikampus lee los avisos de tus clases', runtimeSafe: true },
    { id: 'pva-files', label: 'Archivos del aula', path: paths.pvaFiles, purpose: 'Copia local de los materiales de la PVA (PDF, presentaciones, páginas)', keepable: true, runtimeSafe: true },
    { id: 'backups', label: 'Copias de seguridad', path: paths.backups, purpose: 'Copias diarias y pre-upgrade', keepable: true, runtimeSafe: true },
    { id: 'diagnostics', label: 'Diagnósticos', path: diagnosticsDir, purpose: 'Capturas y textos de fallas (pueden contener PII del portal)', runtimeSafe: true },
    { id: 'runtime', label: 'Runtime del agente', path: paths.runtime, purpose: 'Lock, PID y token del healthcheck' },
    { id: 'browsers', label: 'Browser administrado', path: paths.browsers, purpose: 'Chromium descargado por Playwright', keepable: true },
  ];
  return items.map((item) => {
    const exists = fs.existsSync(item.path);
    return {
      ...item,
      exists,
      bytes: exists ? sizeOf(item.path) : 0,
      keepable: item.keepable ?? false,
      runtimeSafe: item.runtimeSafe ?? false,
    };
  });
}

// Lo que no es un archivo: las suscripciones push y las sesiones registradas
// en la base. Se enumeran aparte porque su borrado pasa por otra API, pero el
// usuario tiene que verlos en el preview.
export function externalErasures() {
  return [
    {
      id: 'keychain',
      label: 'Secretos en el llavero del sistema',
      purpose: 'Contraseñas del portal y de la PVA, token y llave de acceso de la PVA, si mikampus los guardó ahí',
    },
    { id: 'push', label: 'Suscripciones push', purpose: 'Endpoints de notificación registrados por cada navegador' },
    { id: 'sessions', label: 'Sesiones de mikampus', purpose: 'Cookies emitidas a los navegadores de este equipo' },
  ];
}

// Lo que mikampus NO puede borrar por vos, dicho en voz alta. Prometer un
// borrado total que el runtime no puede cumplir es peor que no prometerlo:
// el service worker y su caché viven en el navegador, y los logs del agente
// los administra el gestor de servicios del sistema.
export function outsideReach() {
  return [
    {
      id: 'service-worker',
      label: 'Service worker y caché del navegador',
      purpose: 'Se quitan desde el navegador: borra los datos del sitio de localhost o desinstala la PWA.',
    },
    {
      id: 'service-logs',
      label: 'Registros del servicio del sistema',
      purpose: 'mikampus no escribe archivos de log; si instalaste el servicio, la salida vive en journald/Event Viewer/launchd.',
    },
  ];
}

export function erasePreview(env = process.env) {
  const targets = eraseTargets(env);
  return {
    targets,
    external: externalErasures(),
    outsideReach: outsideReach(),
    totalBytes: targets.reduce((sum, item) => sum + item.bytes, 0),
    note: 'Tu cuenta de micampus no se toca: mikampus solo puede borrar lo que escribió en este equipo.',
  };
}

/**
 * Borra los artefactos en disco. `keep` lista los ids preservables que se
 * respetan (por ejemplo `backups` en una desinstalación que conserva datos).
 */
export function eraseLocalArtifacts({ keep = [], onlyRuntimeSafe = false, env = process.env } = {}) {
  // Los secretos primero, y siempre, también en caliente: vaciarlos es lo mismo
  // que hace cerrar sesión con el agente vivo. Salen del archivo y del llavero.
  // Si el llavero no deja borrar alguno, el archivo se conserva: es el único
  // registro de qué quedó allá, y `mikampus llavero estado` lo reintenta.
  const credentialFile = dataPaths(env).credentials;
  const stuckInKeychain = eraseAllSecrets(credentialFile);
  const removed = [];
  for (const target of eraseTargets(env)) {
    if (keep.includes(target.id)) continue;
    if (onlyRuntimeSafe && !target.runtimeSafe) continue;
    if (!target.exists) continue;
    if (target.id === 'credentials' && stuckInKeychain.length > 0) continue;
    fs.rmSync(target.path, { recursive: true, force: true, maxRetries: 1 });
    removed.push(target.path);
  }
  if (stuckInKeychain.length > 0) throw new SecretsNotErasedError(stuckInKeychain, removed);
  return removed;
}

/**
 * Contesta el "borrar todo" de la web. Si el llavero se quedó con algo, los
 * datos ya se borraron: la cookie se limpia igual y el cuerpo dice qué quedó.
 * Cualquier otra falla sube a quien llama.
 */
export function sendEraseResult(res, { cookie, erase }) {
  try {
    const removed = erase();
    res.set('Set-Cookie', cookie);
    res.json({ ok: true, removed, note: 'Para borrar también la base, el vault y el browser descargado, ejecuta `mikampus erase-data --yes`.' });
  } catch (err) {
    if (!err?.secretsNotErased) throw err;
    res.set('Set-Cookie', cookie);
    res.status(500).json({ ok: false, pending: err.pending, removed: err.removed, error: err.message });
  }
}

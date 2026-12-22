import { hasLiveCredentials, withPage } from './session.js';
import { LOCAL_USER_ID } from './users.js';
import { notifyFromEvent } from './notify.js';
import { db } from './db.js';
import { readMeta, writeMeta } from './appMeta.js';
import { syncCatalogCourse } from './peoplesoft/catalog.js';
import { syncSchedule } from './peoplesoft/mySchedule.js';
import { readTerms } from './terms.js';
import { reportOperatorFailure, reportOperatorSuccess } from './operatorNotify.js';
import { enrollmentInFlight, enrollmentPortal } from './enrollments.js';
import { recoverReviews } from './enrollmentReview.js';

// The student's manual enrollment lives in enrollments.js. It is re-exported
// here only for the write lane, which already reaches it through this module.
// This module never calls it: scripts/test-enroll-guard.mjs fails if it does.
export { runEnrollNow } from './enrollments.js';

// Nothing enrolls by itself (DESIGN.md, Inscripción ronda 4): no fixed-time
// schedule, no automatic enrollment from the watcher. What stays is the seat
// watcher, which only reads and notifies, persisted so it survives a restart.
// user_id stays in the tables for old local data; the runtime only knows the
// local identity.

// Qué mira el watcher. La distinción no es cosmética: son dos hechos distintos
// del portal y le sirven a personas distintas.
//
//   seats  — se liberó un asiento en LA sección que ya elegiste en el carrito.
//            Es lo que te deja entrar sin cambiar nada de tu horario.
//   groups — apareció un NRC que antes no existía, con cupo. No es tu sección:
//            es la universidad abriendo un grupo nuevo, y sirve para decidir un
//            swap.
//
// Ninguno de los dos inscribe: avisan, y tú confirmas.
//
// Elegir uno no cambia lo que se le pide al portal —el scan de una materia es
// el mismo y lo comparten todos los watchers—, solo qué te interrumpe. Por eso
// acotar el alcance no hace el watcher más rápido ni más liviano: lo hace menos
// ruidoso, que es el problema real.
export const WATCHER_SCOPES = ['seats', 'groups', 'both'];
export const DEFAULT_WATCHER_SCOPE = 'both';
export const WATCHER_SCOPE_LABELS = {
  seats: 'solo cupos de tus secciones',
  groups: 'solo grupos nuevos',
  both: 'cupos y grupos nuevos',
};

function scopeWatches(scope, what) {
  return scope === 'both' || scope === what;
}

const listeners = new Set();
export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Todo evento pasa por la política de notificaciones antes de llegar al SSE:
// nadie decide por su cuenta si molestar al usuario (ver notify.js). Un fallo
// notificando no puede tumbar la operación que lo emitió — la notificación es
// el accesorio, la inscripción es el trabajo.
//
// Los eventos personales llevan userId; el SSE de cada usuario filtra por él
// (un evento sin userId es de la app entera y lo ven todos).
function emit(event) {
  try {
    notifyFromEvent(event);
  } catch (err) {
    console.warn(`[notify] no se pudo notificar: ${err.message}`);
  }
  for (const fn of listeners) fn(event);
}

// El feed de actividad (SSE) es de toda la app, no solo del scheduler: otras
// operaciones en vivo (leer el horario, refrescar cupos) también publican acá.
export const emitEvent = emit;

export function getState(userId) {
  const watcher = db
    .prepare('SELECT last_check_at, status, next_check_at, consecutive_failures, pause_reason, last_state, scope FROM watchers WHERE user_id = ?')
    .get(userId);
  return {
    // Es el ciclo efectivo, no una promesa de que el siguiente tick global le
    // toque a ESTA materia. Con N materias y presupuesto B, una materia se
    // revisa como máximo cada ceil(N / B) ticks.
    // El ritmo configurado se sirve SIEMPRE, haya watcher o no: la pantalla
    // tiene que poder mostrarlo y dejarlo cambiar antes de encenderlo, no
    // solamente mientras corre.
    watcherSettings: {
      tickMs: watcherTickMs(),
      minTickMs: MIN_WATCHER_TICK_MS,
      maxTickMs: MAX_WATCHER_TICK_MS,
      watchedCourses: watchedCourses().length,
      effectiveIntervalMs: effectiveWatcherIntervalMs(),
    },
    watcher: watcher
      ? {
          intervalMs: effectiveWatcherIntervalMs(),
          tickMs: watcherTickMs(),
          lastCheckAt: watcher.last_check_at ?? null,
          scope: watcher.scope ?? DEFAULT_WATCHER_SCOPE,
          status: watcher.status,
          nextCheckAt: watcher.next_check_at ?? null,
          consecutiveFailures: watcher.consecutive_failures ?? 0,
          pauseReason: watcher.pause_reason ?? null,
          lastState: watcher.last_state ?? null,
        }
      : null,
  };
}

// ── Prioridad sobre la única sesión del portal (P1) ─────────────────────────
//
// `withPage` es una fila FIFO: encolar un refresh de carrito delante de un
// submit lo retrasa de verdad, y ese retraso se mide en cupos perdidos. El
// orquestador de sincronización consulta este gate ANTES de encolar nada.
//
// The critical operation is an enrollment the student confirmed
// (enrollments.js counts it while it runs), or a submit a persisted row says
// is still on its way. A pending fixed-time row no longer holds anything: it
// never fires.

/**
 * Por qué una operación no crítica no debe tocar el portal ahora. null = libre.
 */
export function portalPriorityHold(userId) {
  if (enrollmentInFlight()) return 'hay una inscripción en curso: el portal queda para esa operación';
  const busy = db
    .prepare("SELECT 1 FROM schedules WHERE user_id = ? AND state IN ('preparing', 'submitting') LIMIT 1")
    .get(userId);
  if (busy) return 'hay una inscripción en curso: el portal queda para esa operación';
  return null;
}

// ── Lo que dejó la inscripción programada ─────────────────────────────────
//
// Fixed-time enrollment no longer exists. Its rows stay in `schedules` (a
// retired row can be read back and the change undone) and DELETE /api/schedule
// still clears them.
export const SCHEDULE_RETIRED_NOTICE =
  'La inscripción programada ya no existe. Te aviso cuando abra tu cita y la confirmas tú.';

export function cancelSchedule(userId) {
  const { changes } = db.prepare('DELETE FROM schedules WHERE user_id = ?').run(userId);
  if (changes) {
    emit({ type: 'schedule-set', userId, atISO: null });
    emit({ type: 'log', userId, message: 'Programación borrada' });
  }
}

/**
 * Turns off what the previous version could fire by itself: a pending
 * fixed-time schedule and a watcher with automatic enrollment. Nothing is
 * deleted. A schedule caught mid-submit by a crash becomes 'uncertain', so
 * reconcileUncertainSchedules reads Mi Horario instead of guessing. Each
 * affected student gets one notice; a start that finds nothing says nothing.
 */
function retireSelfEnrollment() {
  const users = new Set();
  const retire = db.prepare(
    "UPDATE schedules SET state = ?, updated_at = datetime('now'), last_error = ? WHERE user_id = ?"
  );
  for (const row of db.prepare("SELECT user_id, state FROM schedules WHERE state IN ('pending', 'preparing', 'submitting')").all()) {
    if (row.state === 'submitting') {
      retire.run('uncertain', 'El agente se detuvo durante el envío', row.user_id);
    } else {
      retire.run('retired', SCHEDULE_RETIRED_NOTICE, row.user_id);
      users.add(row.user_id);
    }
  }
  for (const row of db.prepare('SELECT user_id FROM watchers WHERE auto_enroll = 1').all()) {
    db.prepare('UPDATE watchers SET auto_enroll = 0 WHERE user_id = ?').run(row.user_id);
    users.add(row.user_id);
  }
  for (const userId of users) {
    emit({
      type: 'notice',
      userId,
      level: 'info',
      title: 'Ya no hay inscripción automática',
      body: SCHEDULE_RETIRED_NOTICE,
      key: 'schedule-retired',
    });
  }
  return users.size;
}

// ── Watcher compartido (persistido) ───────────────────────────────────────
//
// El carrito es una preferencia personal, pero el cupo de ICC-321 es el mismo
// para todos. Leer N carritos cada 45s era N sesiones y N navegaciones para
// descubrir ese único dato. Ahora los carritos cacheados forman la unión de
// materias vigiladas y la cuenta de servicio consulta cada materia una vez.

function positiveEnv(name, fallback, minimum = 1) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= minimum ? Math.floor(value) : fallback;
}

// El ritmo del watcher es una decisión de quien lo enciende, no del despliegue.
// Antes solo se podía cambiar con WATCHER_INTERVAL_MS antes de arrancar el
// agente: para vigilar más agresivamente durante tu hora de inscripción había
// que reiniciar todo. Ahora la variable de entorno solo fija el DEFAULT y la
// preferencia vive en app_meta, donde backup/restore/erase ya la cubren.
//
// El piso de 30s no es negociable desde la UI: por debajo de eso se le pega al
// portal más rápido de lo que una página de PeopleSoft termina de cargar, y lo
// único que se consigue es que la cuenta llame la atención. El techo de una
// hora es donde "vigilar" deja de significar algo durante una inscripción.
const WATCHER_TICK_DEFAULT_MS = positiveEnv('WATCHER_INTERVAL_MS', 45_000, 30_000);
export const MIN_WATCHER_TICK_MS = 30_000;
export const MAX_WATCHER_TICK_MS = 60 * 60_000;
const WATCHER_TICK_KEY = 'watcher.tickMs';

const WATCHER_SCRAPE_BUDGET = positiveEnv('WATCHER_SCRAPE_BUDGET', 1);
const WATCHER_CAREER = process.env.SYNC_CAREER || 'GRDO';

export function watcherTickMs() {
  // El valor ausente se compara contra null y no se pasa por Number():
  // Number(null) es 0, que es finito, y sin este cuidado "nunca lo configuré"
  // se leía como "cero milisegundos" y terminaba pegado al piso de 30s.
  const raw = readMeta(WATCHER_TICK_KEY);
  if (raw == null || raw === '') return WATCHER_TICK_DEFAULT_MS;
  const stored = Number(raw);
  if (!Number.isFinite(stored)) return WATCHER_TICK_DEFAULT_MS;
  return Math.min(Math.max(Math.floor(stored), MIN_WATCHER_TICK_MS), MAX_WATCHER_TICK_MS);
}

/**
 * Cambia el ritmo y lo aplica ya: si el watcher está corriendo, el timer se
 * rearma con el valor nuevo en vez de esperar a que alguien lo apague y lo
 * vuelva a encender. `next_check_at` se recalcula sobre el último check real
 * para que la cuenta regresiva de la UI no quede mintiendo.
 */
export function setWatcherTickMs(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < MIN_WATCHER_TICK_MS || value > MAX_WATCHER_TICK_MS) {
    throw new Error(
      `El intervalo tiene que estar entre ${MIN_WATCHER_TICK_MS / 1000}s y ${MAX_WATCHER_TICK_MS / 60_000} min`
    );
  }
  writeMeta(WATCHER_TICK_KEY, String(Math.floor(value)));
  const tick = watcherTickMs();
  db.prepare('UPDATE watchers SET interval_ms = ?').run(tick);
  if (sharedTimer) {
    clearInterval(sharedTimer);
    sharedTimer = setInterval(() => runSharedWatcherTick().catch(() => {}), tick);
  }
  // La próxima consulta se recalcula en JS y no con datetime() de SQLite: la
  // columna guarda ISO-8601 con zona, y dejar que SQLite escriba su propio
  // formato produciría dos formatos distintos en la misma columna.
  const step = effectiveWatcherIntervalMs();
  for (const row of db.prepare("SELECT user_id, last_check_at AS lastCheckAt FROM watchers WHERE status = 'running'").all()) {
    const base = row.lastCheckAt ? new Date(row.lastCheckAt).getTime() : Date.now();
    db.prepare('UPDATE watchers SET next_check_at = ? WHERE user_id = ?').run(
      new Date(base + step).toISOString(),
      row.user_id
    );
  }
  publishWatcherState();
  emit({ type: 'log', message: `Ritmo del watcher: cada ${Math.round(tick / 1000)}s` });
  return tick;
}

let sharedTimer = null;
let sharedRunning = false;
let lastCourseKey = null;

// Es una costura de transporte, no una alternativa de producto: permite que
// el test ejercite el diff y la persistencia sin abrir Chromium ni tocar PUCMM.
let scanWatchedCourse = (target) =>
  withPage(LOCAL_USER_ID, (page) =>
    syncCatalogCourse(page, { term: target.term, career: target.career, courseCode: target.courseCode })
  );

export function setSharedWatcherScanner(scanner) {
  const previous = scanWatchedCourse;
  scanWatchedCourse = scanner;
  return () => {
    scanWatchedCourse = previous;
  };
}

function watcherTerm() {
  // El scraper necesita un STRM; una etiqueta como "Septiembre de 2026" no
  // sirve para el select del portal. SYNC_TERM permite operar antes del primer
  // sync de términos, como ya lo hace el cron de catálogo.
  return process.env.SYNC_TERM || readTerms().next?.code || null;
}

function watchedCourses() {
  return db
    .prepare(
      `SELECT DISTINCT c.course_code AS course_code, COALESCE(k.career, ?) AS career
       FROM watchers w
       JOIN cart_rows c ON c.user_id = w.user_id
       LEFT JOIN courses k ON k.code = c.course_code
       WHERE c.course_code IS NOT NULL AND w.status = 'running'
       ORDER BY c.course_code, career`
    )
    .all(WATCHER_CAREER)
    .map((row) => ({ courseCode: row.course_code, career: row.career || WATCHER_CAREER }));
}

function effectiveWatcherIntervalMs() {
  return Math.ceil(Math.max(watchedCourses().length, 1) / WATCHER_SCRAPE_BUDGET) * watcherTickMs();
}

function watchersForCourse(courseCode) {
  return db
    .prepare(
      `SELECT w.user_id AS user_id, c.class_nbr AS class_nbr, w.scope AS scope
       FROM watchers w JOIN cart_rows c ON c.user_id = w.user_id
       WHERE c.course_code = ? AND w.status = 'running'
       ORDER BY w.activation_order, w.user_id`
    )
    .all(courseCode);
}

function seatState(courseCode, term) {
  return new Map(
    db
      .prepare(
        `SELECT s.class_nbr AS class_nbr, s.section AS section, latest.status AS status
         FROM sections s
         JOIN courses c ON c.id = s.course_id
         LEFT JOIN seats_snapshot latest ON latest.id = (
           SELECT id FROM seats_snapshot WHERE section_id = s.id ORDER BY captured_at DESC, id DESC LIMIT 1
         )
         WHERE c.code = ? AND s.term = ?`
      )
      .all(courseCode, term)
      .map((row) => [row.class_nbr, row])
  );
}

function publishWatcherState() {
  for (const row of db.prepare('SELECT user_id, status, pause_reason FROM watchers').all()) {
    emit({ type: 'watcher-set', userId: row.user_id, enabled: row.status === 'running', status: row.status, reason: row.pause_reason ?? null, intervalMs: effectiveWatcherIntervalMs() });
  }
}

function activeWatcherCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM watchers WHERE status = 'running'").get().n;
}

function pauseWatcher(userId, status, reason) {
  db.prepare('UPDATE watchers SET status = ?, pause_reason = ?, next_check_at = NULL WHERE user_id = ?').run(status, reason, userId);
  disarmSharedWatcherIfIdle();
  emit({ type: 'watcher-set', userId, enabled: false, status, reason });
}

function nextWatchedCourses(courses) {
  if (!courses.length) return [];
  const start = Math.max(
    courses.findIndex((course) => `${course.courseCode}:${course.career}` === lastCourseKey) + 1,
    0
  );
  const selected = Array.from({ length: Math.min(WATCHER_SCRAPE_BUDGET, courses.length) }, (_, offset) =>
    courses[(start + offset) % courses.length]
  );
  lastCourseKey = `${selected.at(-1).courseCode}:${selected.at(-1).career}`;
  return selected;
}

function markChecked(courseCode, at) {
  const owners = watchersForCourse(courseCode);
  for (const owner of owners) {
    db.prepare("UPDATE watchers SET last_check_at = ?, next_check_at = ?, status = 'running', consecutive_failures = 0, pause_reason = NULL, last_state = 'checked' WHERE user_id = ?")
      .run(at, new Date(new Date(at).getTime() + effectiveWatcherIntervalMs()).toISOString(), owner.user_id);
  }
  return owners;
}

async function handleCourseScan(target, progress = {}) {
  const before = seatState(target.courseCode, target.term);
  const hadBaseline = [...before.values()].some((section) => section.status != null);
  const owners = watchersForCourse(target.courseCode);
  for (const owner of owners) {
    if (!hasLiveCredentials(owner.user_id)) {
      pauseWatcher(owner.user_id, 'credentials-required', 'No hay credencial guardada');
      emit({ type: 'notice', userId: owner.user_id, level: 'error', title: 'Watcher detenido: no hay credencial guardada', body: 'Inicia sesión de nuevo para volver a consultar el portal.', key: 'watcher-credentials-required' });
    }
  }
  const credentialedOwners = watchersForCourse(target.courseCode);
  if (!credentialedOwners.length) return;

  // El watcher tarda segundos por materia y hasta ahora era una caja negra: la
  // UI solo veía el resultado. Estos eventos existen para que la pantalla pueda
  // mostrar QUÉ se está consultando mientras pasa, no solo qué pasó.
  emit({
    type: 'watcher-tick',
    phase: 'course',
    courseCode: target.courseCode,
    term: target.term,
    index: progress.index ?? 0,
    total: progress.total ?? 1,
  });

  try {
    await scanWatchedCourse(target);
    reportOperatorSuccess(`watcher:${target.courseCode}`);
  } catch (err) {
    emit({
      type: 'watcher-tick',
      phase: 'course-error',
      courseCode: target.courseCode,
      index: progress.index ?? 0,
      total: progress.total ?? 1,
      error: err.message,
    });
    for (const owner of credentialedOwners) {
      if (err?.needsCredentials || err?.credentialRejected) {
        // Un rechazo de password, MFA o CAPTCHA no se reintenta en bucle. Se
        // corta el watcher y se elimina la excepción persistida; la persona
        // deberá iniciar sesión y consentir de nuevo desde la UI.
        pauseWatcher(owner.user_id, 'credentials-required', 'PeopleSoft pidió volver a iniciar sesión o rechazó la credencial');
      } else {
        db.prepare("UPDATE watchers SET status = 'backing-off', consecutive_failures = consecutive_failures + 1, pause_reason = ?, next_check_at = ? WHERE user_id = ?")
          .run(err.message, new Date(Date.now() + effectiveWatcherIntervalMs()).toISOString(), owner.user_id);
      }
      emit({
        type: 'notice',
        userId: owner.user_id,
        level: 'error',
        title: err?.needsCredentials ? 'Watcher detenido: se requiere iniciar sesión' : `El watcher no pudo consultar ${target.courseCode}`,
        body: err?.needsCredentials ? 'El portal rechazó, pidió un paso adicional o venció la credencial. No se harán más intentos automáticos.' : err.message,
        key: `watcher-course-error:${target.courseCode}`,
      });
    }
    reportOperatorFailure(`watcher:${target.courseCode}`, err.message).catch(() => {});
    return;
  }

  const checkedAt = new Date().toISOString();
  const activeOwners = markChecked(target.courseCode, checkedAt);
  const after = seatState(target.courseCode, target.term);

  // El resultado de ESTA materia, con números: cuántas secciones se miraron y
  // cuántas quedaron abiertas. Es lo que hace que la pantalla pueda decir "3 de
  // 7 secciones abiertas" en vez de un spinner sin contenido.
  const sections = [...after.values()];
  emit({
    type: 'watcher-tick',
    phase: 'course-done',
    courseCode: target.courseCode,
    index: progress.index ?? 0,
    total: progress.total ?? 1,
    at: checkedAt,
    sections: sections.length,
    open: sections.filter((section) => section.status === 'open').length,
    // Un cambio de estado respecto del snapshot anterior es lo único que
    // justifica que alguien mire la pantalla: el resto es rutina.
    changed: sections.filter((section) => before.get(section.class_nbr)?.status !== section.status).length,
  });

  // Una primera observación llena el baseline, no anuncia como "nuevo" todo
  // el catálogo que todavía no estaba cacheado. A partir de ahí, cada NRC que
  // aparezca con cupo sí es una oportunidad distinta para elegir en el carrito.
  if (hadBaseline) {
    const newOpen = [...after.values()].filter((section) => !before.has(section.class_nbr) && section.status === 'open');
    if (newOpen.length) {
      const labels = newOpen.map((section) => `NRC ${section.class_nbr}${section.section ? ` (${section.section})` : ''}`).join(', ');
      const audience = new Set(
        activeOwners.filter((owner) => scopeWatches(owner.scope, 'groups')).map((owner) => owner.user_id)
      );
      for (const userId of audience) {
        emit({
          type: 'notice',
          userId,
          level: 'info',
          title: `Abrieron grupo nuevo de ${target.courseCode}`,
          body: `${labels} tiene cupo. Entra al carrito para cambiar de sección.`,
          key: `watcher-new-section:${target.courseCode}:${newOpen.map((section) => section.class_nbr).join('|')}`,
        });
      }
    }
  }

  // A seat opening in the section the student chose is announced, never
  // taken: the student confirms the enrollment in the app.
  const openedByUser = new Map();
  for (const owner of activeOwners) {
    if (!scopeWatches(owner.scope, 'seats')) continue;
    const previous = before.get(owner.class_nbr);
    const current = after.get(owner.class_nbr);
    if (!previous || previous.status === 'open' || current?.status !== 'open') continue;
    const classNbrs = openedByUser.get(owner.user_id) ?? [];
    classNbrs.push(owner.class_nbr);
    openedByUser.set(owner.user_id, classNbrs);
  }
  for (const [userId, classNbrs] of openedByUser) {
    emit({
      type: 'notice',
      userId,
      level: 'info',
      title: `Apareció cupo en ${target.courseCode}`,
      body: `Tu sección (NRC ${classNbrs.join(', ')}) tiene cupo; entra a confirmar tu inscripción.`,
      key: `watcher-seat-open:${target.courseCode}:${classNbrs.join('|')}`,
    });
  }
}

export async function runSharedWatcherTick() {
  if (sharedRunning) return false;
  const term = watcherTerm();
  const courses = watchedCourses();
  if (!courses.length || !term) return false;

  sharedRunning = true;
  const startedAt = new Date().toISOString();
  const batch = nextWatchedCourses(courses);
  try {
    emit({
      type: 'watcher-tick',
      phase: 'start',
      at: startedAt,
      total: batch.length,
      // El universo completo, no solo el lote: el watcher rota entre materias
      // para no pedirle todo al portal de una vez, y esconder eso hacía parecer
      // que solo vigilaba una.
      watching: courses.map((course) => course.courseCode),
      courses: batch.map((course) => course.courseCode),
    });
    for (const [index, course] of batch.entries()) {
      await handleCourseScan({ ...course, term }, { index, total: batch.length });
    }
    publishWatcherState();
    emit({
      type: 'watcher-tick',
      phase: 'done',
      at: new Date().toISOString(),
      total: batch.length,
      elapsedMs: Date.now() - new Date(startedAt).getTime(),
      nextCheckAt: new Date(Date.now() + effectiveWatcherIntervalMs()).toISOString(),
    });
    return true;
  } finally {
    sharedRunning = false;
  }
}

function armSharedWatcher() {
  if (sharedTimer || activeWatcherCount() === 0) return;
  runSharedWatcherTick().catch(() => {});
  sharedTimer = setInterval(() => runSharedWatcherTick().catch(() => {}), watcherTickMs());
}

function disarmSharedWatcherIfIdle() {
  if (activeWatcherCount() > 0) return;
  clearInterval(sharedTimer);
  sharedTimer = null;
  lastCourseKey = null;
}

export const WATCHER_ENROLLS_NOTHING = 'El vigía solo avisa: la inscripción la confirmas tú.';

/**
 * The body of POST /api/watch. A client that still sends autoEnroll or
 * appointmentAt (even false or null) gets a 400 that says why, so an old
 * screen cannot believe it armed something.
 */
export function parseWatchRequest(body) {
  const value = body ?? {};
  if (Object.hasOwn(value, 'autoEnroll') || Object.hasOwn(value, 'appointmentAt')) {
    throw new Error(`${WATCHER_ENROLLS_NOTHING} Quita autoEnroll y appointmentAt de la petición.`);
  }
  return { enabled: value.enabled, scope: value.scope ?? DEFAULT_WATCHER_SCOPE, intervalMs: value.intervalMs };
}

export function startWatcher(userId, { autoEnroll = false, appointmentAt = null, scope = DEFAULT_WATCHER_SCOPE } = {}) {
  if (!WATCHER_SCOPES.includes(scope)) throw new Error(`Alcance de watcher desconocido: ${scope}`);
  // The write lane still passes autoEnroll: false and appointmentAt: null.
  // Anything else asks for what no longer exists, and is refused out loud.
  if (autoEnroll || appointmentAt != null) throw new Error(WATCHER_ENROLLS_NOTHING);
  stopWatcher(userId);
  const activationOrder = db.prepare('SELECT COALESCE(MAX(activation_order), 0) + 1 AS next FROM watchers').get().next;
  db.prepare(
    `INSERT INTO watchers (user_id, interval_ms, auto_enroll, activation_order, appointment_at, scope)
     VALUES (?, ?, 0, ?, NULL, ?)
     ON CONFLICT(user_id) DO UPDATE SET interval_ms = excluded.interval_ms,
       auto_enroll = 0, activation_order = excluded.activation_order,
       appointment_at = NULL, scope = excluded.scope, status = 'running', pause_reason = NULL,
       consecutive_failures = 0, last_started_at = datetime('now'), created_at = datetime('now')`
  ).run(userId, watcherTickMs(), activationOrder, scope);
  armSharedWatcher();
  publishWatcherState();
  emit({
    type: 'log',
    userId,
    message: `Watcher compartido activado (${WATCHER_SCOPE_LABELS[scope]}, solo avisa, ciclo efectivo: ${Math.round(effectiveWatcherIntervalMs() / 1000)}s)`,
  });
}

export function stopWatcher(userId) {
  const existed = db.prepare('SELECT 1 FROM watchers WHERE user_id = ?').get(userId);
  db.prepare('DELETE FROM watchers WHERE user_id = ?').run(userId);
  if (existed) {
    disarmSharedWatcherIfIdle();
    emit({ type: 'watcher-set', userId, enabled: false });
    publishWatcherState();
    emit({ type: 'log', userId, message: 'Watcher desactivado' });
  }
}

// ── Restauración al arrancar ───────────────────────────────────────────────
// Only the seat watcher comes back. Whatever the previous version left armed
// to enroll by itself is turned off first (retireSelfEnrollment).
export function restoreTimers() {
  const retired = retireSelfEnrollment();
  const watchers = activeWatcherCount();
  if (watchers) armSharedWatcher();
  return { watchers, retired };
}

// Un timeout durante submit no autoriza otro submit. Al iniciar, si la
// autorización sigue disponible, refrescamos Mi Horario contra el portal y
// dejamos evidencia de la reconciliación; la UI puede mostrar el resultado y
// la persona decide cualquier acción posterior. Two kinds of rows: the reviews
// the student confirmed (src/enrollmentReview.js) and the fixed-time schedules
// only old versions made. Neither one ever sends again.
export async function reconcileUncertainSchedules() {
  const reviews = recoverReviews({ portal: enrollmentPortal, clock: () => Date.now(), emit });
  reviews.catch((error) => console.warn(`[scheduler] no se pudo leer qué pasó con un envío: ${error.message}`));
  const rows = db.prepare("SELECT user_id, at_iso FROM schedules WHERE state = 'uncertain'").all();
  for (const row of rows) {
    if (!hasLiveCredentials(row.user_id)) {
      emit({ type: 'notice', userId: row.user_id, level: 'error', title: 'Inscripción incierta requiere revisión', body: 'El agente se detuvo durante el envío y no hay credencial vigente para reconciliar. Revisa Mi Horario antes de reintentar.', key: `schedule-uncertain:${row.at_iso}` });
      continue;
    }
    try {
      await withPage(row.user_id, (page) => syncSchedule(page, { userId: row.user_id }), { retry: true });
      db.prepare("UPDATE schedules SET state = 'reconciled', updated_at = datetime('now'), last_error = 'Mi Horario fue actualizado tras un envío incierto; verifica el resultado antes de volver a inscribirte.' WHERE user_id = ?").run(row.user_id);
      emit({ type: 'notice', userId: row.user_id, level: 'info', title: 'Inscripción reconciliada', body: 'Actualizamos Mi Horario tras un submit incierto. No se envió ningún segundo submit.', key: `schedule-reconciled:${row.at_iso}` });
    } catch (error) {
      emit({ type: 'notice', userId: row.user_id, level: 'error', title: 'No se pudo reconciliar la inscripción incierta', body: error.message, key: `schedule-reconcile-error:${row.at_iso}` });
    }
  }
  return rows.length;
}

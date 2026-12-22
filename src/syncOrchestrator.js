import { db, lastSync, logSync } from './db.js';
import { readMeta, writeMeta } from './appMeta.js';
import { hasLiveCredentials, withPage } from './session.js';
import { readTerms, reconcileTerms, planningTerm } from './terms.js';
import { syncCart } from './peoplesoft/cart.js';
import { syncSchedule, latestScheduledTerm } from './peoplesoft/mySchedule.js';
import { fetchGrades, saveGrades, diffPublishedGrades, readGrades } from './peoplesoft/grades.js';
import { fetchAdvisement, saveRequirementTree, earliestGradeTerm } from './peoplesoft/advisement.js';
import { fetchHolds, saveHolds } from './peoplesoft/holds.js';
import { fetchAccount, saveAccount } from './peoplesoft/account.js';
import { fetchEvaluations, saveEvaluations } from './peoplesoft/evaluations.js';
import { syncEnrollmentWindows } from './peoplesoft/enrollmentWindows.js';
import { syncAcademicCalendar } from './academicCalendar.js';
import { hasPvaCredential } from './moodle/session.js';
import { syncIdentity, syncSiteConfig } from './moodle/identity.js';
import { syncCourses, syncContents, activeCourses } from './moodle/courses.js';
import { syncAssignments, syncSubmissions } from './moodle/assignments.js';
import { syncGrades } from './moodle/grades.js';
import { syncCalendar } from './moodle/calendar.js';
import { syncForums, syncNotifications } from './moodle/forums.js';
import { syncFiles, filesUsage } from './moodle/files.js';
import { deliverAlerts, alertPrefs } from './moodle/alerts.js';
import { recordHeartbeat } from './runtime.js';
import { checkSourceHealth } from './sourceHealth.js';
import { pausedSources } from './readingPrefs.js';
import * as scheduler from './scheduler.js';

// El orquestador de sincronización (P1). Antes cada pantalla decidía por su
// cuenta cuándo salir al portal: Layout refrescaba al montar, cada ruta tenía
// su botón, y `REFRESH_POLICY` era una lista plana sin dependencias. El
// resultado era que "actualizar" significaba una cosa distinta en cada lugar y
// que nadie podía responder "¿qué está viejo y por qué?".
//
// Acá hay una sola definición de frescura, una sola cola y un solo orden. Las
// reglas duras, en orden de prioridad:
//
//   1. Una inscripción en curso manda. Un submit jamás se interrumpe para
//      refrescar el carrito — el cupo no vuelve, el carrito sí.
//   2. Nunca dos operaciones de la misma fuente a la vez. Diez componentes
//      pidiendo lo mismo producen UNA consulta.
//   3. Sin sesión no se inventa custodia: la fuente queda `paused` con su
//      último dato bueno, no se persiste una credencial nueva para poder
//      refrescar en background.
//   4. Volver de dormir hace UNA pasada fresca, no el replay de los ticks que
//      se perdieron mientras la laptop estaba cerrada.

// ── Registro de fuentes ─────────────────────────────────────────────────────
// Cada fuente declara todo lo que el orquestador necesita saber de ella. El
// orden del array no decide nada: el orden real sale de `dependsOn`.

const HOUR = 60 * 60_000;

// Una fuente rota no vuelve a estar fresca nunca —la frescura mide el último
// ÉXITO— así que sin esta espera queda vencida para siempre y el tick la
// reintenta cada dos minutos indefinidamente. Con el parser de Enrollment Dates
// roto eso significó 734 consultas al portal de la universidad en ocho días,
// todas idénticas y todas fallidas. El error sigue visible en la UI: lo único
// que cambia es cada cuánto se vuelve a molestar a PeopleSoft.
const FAILURE_COOLDOWN_MS = 30 * 60_000;

// last_run_at se guarda con datetime('now'), que es UTC sin sufijo; last_success_at
// ya viene en ISO. Las dos formas pasan por acá para no repetir el parseo.
function toMillis(stamp) {
  if (!stamp) return null;
  const iso = stamp.includes('T') ? stamp : `${stamp.replace(' ', 'T')}Z`;
  const ms = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export const SOURCES = [
  {
    key: 'terms',
    label: 'Ciclos',
    // Descubrir y reconciliar ciclos va SIEMPRE primero: horario, carrito,
    // ventanas y watcher se cuelgan de la identidad que produce esta fuente.
    dependsOn: [],
    ttlMs: 6 * HOUR,
    needsPortal: false,
    invalidates: ['terms', 'term-context'],
    async run() {
      const result = reconcileTerms();
      return { detail: `${readTerms().terms.length} ciclo(s) conocidos`, result };
    },
  },
  {
    key: 'mySchedule',
    label: 'Horario',
    dependsOn: ['terms'],
    ttlMs: 12 * HOUR,
    needsPortal: true,
    invalidates: ['my-schedule', 'agenda', 'dashboard'],
    async run({ userId, onStep }) {
      const schedule = await withPage(userId, (page) => syncSchedule(page, { userId, onStep }));
      // El sync trae el STRM junto a la etiqueta: reconciliar acá cierra la
      // identidad del ciclo antes de que nadie lea el horario.
      reconcileTerms();
      return { detail: `${schedule.courses.length} materia(s) inscritas` };
    },
  },
  {
    key: 'enrollmentWindows',
    label: 'Ventana de inscripción',
    dependsOn: ['terms'],
    ttlMs: 6 * HOUR,
    needsPortal: true,
    invalidates: ['enrollment-windows', 'dashboard'],
    relevant: () => Boolean(enrollmentTerm()),
    async run({ userId, onStep }) {
      const windows = await withPage(userId, (page) => syncEnrollmentWindows(page, { userId, onStep }));
      return { detail: windows.length ? `${windows.length} sesión(es)` : 'el portal no publica ninguna ventana ahora' };
    },
  },
  {
    key: 'cart',
    label: 'Carrito',
    dependsOn: ['terms'],
    // Diez minutos es el TTL más corto de la app y es deliberado: el carrito es
    // lo único que cambia solo mientras mirás la pantalla.
    ttlMs: 10 * 60_000,
    needsPortal: true,
    invalidates: ['cart', 'dashboard'],
    // Fuera de un ciclo de inscripción, el carrito no cambia y consultarlo cada
    // diez minutos es castigar al portal por nada.
    relevant: () => cartIsRelevant(),
    async run({ userId }) {
      await withPage(userId, (page) => syncCart(page, { userId }));
      return { detail: 'carrito al día' };
    },
  },
  {
    key: 'grades',
    label: 'Notas',
    dependsOn: ['terms'],
    ttlMs: 24 * HOUR,
    needsPortal: true,
    invalidates: ['grades', 'goals', 'insights', 'trajectory', 'dashboard'],
    async run({ userId, emit }) {
      const previous = readGrades(userId);
      const { courses, mismatches, warning } = await withPage(userId, (page) => fetchGrades(page, { userId }));
      const published = diffPublishedGrades(previous, courses);
      saveGrades(userId, courses);
      reconcileTerms();
      for (const course of published) {
        emit({
          type: 'notice',
          userId,
          title: `Se publicó tu nota de ${course.code}: ${course.grade}`,
          body: `${course.title ?? course.code} · ${course.term}`,
          key: `grade:${course.term}:${course.code}:${course.grade}`,
        });
      }
      for (const mismatch of mismatches) {
        emit({ type: 'log', userId, message: `⚠ El índice no cuadra con el portal — ${mismatch}` });
      }
      // La auditoría del índice puede no haberse podido hacer sin que eso
      // invalide las notas. Se dice, y la fuente sigue estando al día.
      if (warning) emit({ type: 'log', userId, message: `⚠ ${warning}` });
      return { detail: warning ? `${courses.length} materia(s) · ${warning}` : `${courses.length} materia(s)` };
    },
  },
  {
    key: 'advisement',
    label: 'Avance',
    // Las proyecciones se recalculan DESPUÉS de notas: proyectar contra un
    // avance viejo y notas nuevas produce un número que no reconcilia con nada.
    dependsOn: ['grades'],
    ttlMs: 7 * 24 * HOUR,
    needsPortal: true,
    invalidates: ['pensum', 'requirements', 'profile', 'goals', 'dashboard'],
    async run({ userId }) {
      const data = await withPage(userId, (page) => fetchAdvisement(page, { userId }));
      const saved = saveRequirementTree(userId, data, { cohortStartTerm: earliestGradeTerm(userId) });
      return { detail: `${saved.groups} grupo(s), ${saved.pensum} materia(s)` };
    },
  },
  {
    key: 'academicCalendar',
    label: 'Calendario académico',
    dependsOn: [],
    // Una vez al día alcanza: PUCMM publica el calendario del año, no un feed.
    ttlMs: 24 * HOUR,
    // No es PeopleSoft: son páginas públicas. No necesita sesión, no toca la
    // cola de Playwright y por eso no cede ante una inscripción en curso —
    // un fetch HTTPS a pucmm.edu.do no le quita el turno a nadie.
    needsPortal: false,
    // El dato es institucional, no personal: su frescura no se guarda por usuario.
    shared: true,
    invalidates: ['academic-calendar', 'dashboard'],
    async run() {
      const { saved, failures } = await syncAcademicCalendar();
      return { detail: failures.length ? `${saved} fecha(s), parcial` : `${saved} fecha(s)` };
    },
  },
  // ── La PVA (Moodle) ───────────────────────────────────────────────────────
  // Fuente distinta, credencial distinta y transporte distinto: no usan
  // Playwright, así que `needsPortal` es false y no ceden ante una inscripción
  // en curso. Lo que sí las pausa es no tener la PVA vinculada (`needsPva`).
  //
  // Los TTL salen de la tabla del mapa, y el orden de `dependsOn` reproduce el
  // arranque en frío: identidad primero (de ahí sale el moodle_userid que casi
  // todas las demás piden como parámetro), después materias, y colgando de
  // materias las cuatro ramas que se pueden pedir en paralelo.
  {
    key: 'pvaIdentity',
    label: 'PVA: identidad',
    dependsOn: [],
    ttlMs: 6 * HOUR,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-identity', 'pva'],
    async run({ userId }) {
      const result = await syncIdentity(userId);
      return { detail: `Moodle ${result.siteVersion} · ${result.functions} funciones expuestas` };
    },
  },
  {
    key: 'pvaConfig',
    label: 'PVA: configuración del sitio',
    dependsOn: ['pvaIdentity'],
    ttlMs: 24 * HOUR,
    needsPortal: false,
    needsPva: true,
    // Es del sitio, no de la persona: su frescura no se guarda por usuario.
    shared: true,
    invalidates: ['pva-config'],
    async run() {
      const result = await syncSiteConfig();
      return { detail: `${result.settings} ajuste(s)` };
    },
  },
  {
    key: 'pvaCourses',
    label: 'PVA: materias',
    dependsOn: ['pvaIdentity'],
    ttlMs: 12 * HOUR,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-courses', 'pva', 'dashboard'],
    async run({ userId }) {
      const result = await syncCourses(userId);
      return { detail: `${result.active} materia(s) del ciclo de ${result.total} matriculadas` };
    },
  },
  {
    key: 'pvaCalendar',
    label: 'PVA: qué vence',
    dependsOn: ['pvaCourses'],
    // El TTL más corto del bloque: los profesores mueven fechas cerca del
    // vencimiento, y es una sola llamada para todas las materias.
    ttlMs: 15 * 60_000,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-calendar', 'agenda', 'dashboard'],
    async run({ userId }) {
      const result = await syncCalendar(userId);
      return { detail: `${result.events} evento(s) con acción pendiente` };
    },
  },
  {
    key: 'pvaGrades',
    label: 'PVA: notas del aula',
    dependsOn: ['pvaCourses'],
    // El overview es el disparador barato: una llamada marca qué libros
    // cambiaron y solo esos gastan una llamada de detalle.
    ttlMs: 30 * 60_000,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-grades', 'dashboard'],
    async run({ userId }) {
      const result = await syncGrades(userId);
      const changes = result.changes.length ? `, ${result.changes.length} cambio(s)` : '';
      return { detail: `${result.detailed} libro(s) al detalle${changes}` };
    },
  },
  {
    key: 'pvaAssignments',
    label: 'PVA: tareas',
    dependsOn: ['pvaCourses'],
    ttlMs: 6 * HOUR,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-assignments', 'agenda', 'dashboard'],
    async run({ userId }) {
      const courseIds = activeCourses(userId).map((course) => course.courseId);
      const result = await syncAssignments(userId, { courseIds });
      return { detail: `${result.assignments} tarea(s) en ${result.courses} materia(s)` };
    },
  },
  {
    key: 'pvaSubmissions',
    label: 'PVA: estado de mis entregas',
    dependsOn: ['pvaAssignments'],
    ttlMs: 30 * 60_000,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-assignments', 'dashboard'],
    async run({ userId }) {
      const result = await syncSubmissions(userId);
      // syncSubmissions no tira cuando todo el lote falla (una tarea no tumba
      // las demás), pero si NINGUNA salió bien la corrida es un fallo: sin el
      // throw, sync_sources quedaba en 'ok', la frescura (que sale del sync_log
      // en 'error') seguía vencida y el tick reintentaba cada minuto sin la
      // espera de FAILURE_COOLDOWN_MS. Mismo criterio que el status del log.
      if (result.failed && !result.saved) throw new Error(result.detail);
      return { detail: result.saved ? `${result.saved} entrega(s) al día` : 'nada que refrescar' };
    },
  },
  {
    key: 'pvaContents',
    label: 'PVA: contenido de las materias',
    dependsOn: ['pvaCourses'],
    // La respuesta más pesada del dominio: piso de 24 h y, adentro, solo se
    // baja el curso que el delta del servidor marcó.
    ttlMs: 24 * HOUR,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-contents'],
    async run({ userId }) {
      const result = await syncContents(userId);
      return { detail: `${result.fetched} materia(s) bajadas, ${result.skipped} sin cambios` };
    },
  },
  {
    key: 'pvaFiles',
    label: 'PVA: materiales',
    // Los archivos se anotan al bajar el árbol, así que sin contenido no hay
    // nada que descargar.
    dependsOn: ['pvaContents'],
    // El blob NO caduca por TTL: se revalida con If-None-Match y el servidor
    // dice max-age de 6 h. Este TTL es cada cuánto se mira si hay material
    // nuevo, no cada cuánto se vuelve a bajar lo mismo.
    ttlMs: 12 * HOUR,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-files', 'pva-contents'],
    async run({ userId }) {
      const result = await syncFiles(userId);
      const usage = filesUsage(userId);
      const megabytes = (usage.bytes / 1024 / 1024).toFixed(1);
      const detail = `${result.downloaded} bajado(s), ${result.indexed} indexado(s) · ${megabytes} MB de ${Math.round(usage.budgetBytes / 1024 / 1024)} MB`;
      return { detail: result.skipped ? `${detail}, ${result.skipped} fuera de presupuesto` : detail };
    },
  },
  {
    key: 'pvaForums',
    label: 'PVA: foros',
    dependsOn: ['pvaCourses'],
    ttlMs: 24 * HOUR,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-forums'],
    async run({ userId }) {
      const courseIds = activeCourses(userId).map((course) => course.courseId);
      const result = await syncForums(userId, { courseIds });
      return { detail: `${result.forums} foro(s), ${result.announcements} de anuncios` };
    },
  },
  {
    key: 'pvaNotifications',
    label: 'PVA: campanita',
    // Depende de foros porque un aviso de mod_forum solo se puede clasificar
    // como anuncio del profesor resolviendo su cmid contra la tabla de foros.
    dependsOn: ['pvaForums'],
    ttlMs: 5 * 60_000,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-notifications', 'dashboard'],
    async run({ userId }) {
      const result = await syncNotifications(userId);
      return { detail: `${result.received} aviso(s), ${result.unreadCount} sin leer` };
    },
  },
  {
    key: 'pvaAlerts',
    label: 'PVA: avisos',
    // Depende de las cuatro ramas que los detectan: cada una asienta lo suyo en
    // el libro cuando corre, y esta entrega lo que quedó pendiente.
    dependsOn: ['pvaAssignments', 'pvaGrades', 'pvaNotifications', 'pvaForums'],
    ttlMs: 5 * 60_000,
    needsPortal: false,
    needsPva: true,
    invalidates: ['pva-alerts', 'notifications'],
    async run({ userId, emit }) {
      const result = deliverAlerts(userId, { emit });
      if (!result.pending) return { detail: 'nada nuevo que avisar' };
      const prefs = alertPrefs();
      // Con los avisos apagados igual se marcan entregados: así el día que se
      // enciendan no llega de golpe todo lo acumulado del semestre.
      return {
        detail: prefs.enabled
          ? `${result.delivered} aviso(s) entregado(s)`
          : `${result.silenced} aviso(s) detectados, en silencio (los avisos del aula están apagados)`,
      };
    },
  },
  {
    key: 'holds',
    label: 'Holds',
    dependsOn: [],
    ttlMs: 12 * HOUR,
    needsPortal: true,
    invalidates: ['holds', 'dashboard'],
    async run({ userId }) {
      const parsed = await withPage(userId, (page) => fetchHolds(page, { userId }));
      saveHolds(userId, parsed.holds);
      return { detail: parsed.holds.length ? `${parsed.holds.length} hold(s) activos` : 'sin holds' };
    },
  },
];

// ── Sources built but not yet seen live ─────────────────────────────────────
// Their readers were written and tested only against invented fragments of
// MiCampus: nobody has seen them run on the real page. Each one turns on after
// the owner's first live reading confirms its ids, and only then: delete its
// key here and add its descriptor to SOURCE_DESCRIPTORS in
// src/shared/sourceHealth.ts (scripts/test-source-health.mjs asks for it).
// While a key is here the orchestrator never schedules it, and the panel API
// answers `no_data` with this reason instead of an error.
export const UNVERIFIED_SOURCES = Object.freeze({
  account: 'La lectura de tu cuenta en MiCampus se enciende después de la primera lectura en vivo del dueño.',
  evaluations: 'La lectura de la evaluación profesoral se enciende después de la primera lectura en vivo del dueño.',
});

const GATED_SOURCES = [
  {
    key: 'account',
    label: 'Cuenta',
    dependsOn: [],
    ttlMs: 12 * HOUR,
    needsPortal: true,
    invalidates: ['account', 'dashboard'],
    async run({ userId }) {
      const account = await withPage(userId, (page) => fetchAccount(page, { userId }));
      saveAccount(userId, account);
      // Counts only: no amount reaches the sync detail.
      return { detail: `${account.charges.length} cargo(s) pendiente(s), ${account.payments.length} pago(s)` };
    },
  },
  {
    key: 'evaluations',
    label: 'Evaluación profesoral',
    dependsOn: [],
    ttlMs: 12 * HOUR,
    needsPortal: true,
    invalidates: ['evaluations', 'dashboard'],
    async run({ userId }) {
      const parsed = await withPage(userId, (page) => fetchEvaluations(page, { userId }));
      saveEvaluations(userId, parsed.evaluations);
      const pending = parsed.evaluations.filter((evaluation) => evaluation.state === 'pending').length;
      return { detail: `${pending} evaluación(es) pendiente(s)` };
    },
  },
];

// Tests and the invented-data captures lift the gate in-process; the app never
// does. Same pattern as setSourceRunner.
const verifiedOverrides = new Set();

/** Whether a source is still waiting for its first live reading. */
export function isUnverifiedSource(key) {
  return Object.hasOwn(UNVERIFIED_SOURCES, key) && !verifiedOverrides.has(key);
}

export function liftUnverifiedSources(keys = Object.keys(UNVERIFIED_SOURCES)) {
  const added = keys.filter((key) => !verifiedOverrides.has(key));
  for (const key of added) verifiedOverrides.add(key);
  return () => {
    for (const key of added) verifiedOverrides.delete(key);
  };
}

// Once a key leaves UNVERIFIED_SOURCES its source joins the registry.
SOURCES.push(...GATED_SOURCES.filter((source) => !Object.hasOwn(UNVERIFIED_SOURCES, source.key)));

/** A source that exists but is not in the registry yet: runnable only by a test. */
export function gatedSource(key) {
  return GATED_SOURCES.find((source) => source.key === key) ?? null;
}

const BY_KEY = new Map(SOURCES.map((source) => [source.key, source]));

// Costura de transporte, no una alternativa de producto: deja que las pruebas
// ejerciten orden, relevancia, prioridad y colapso de concurrencia sin abrir
// Chromium ni tocar PUCMM. Mismo patrón que setSharedWatcherScanner.
const runnerOverrides = new Map();

export function setSourceRunner(key, fn) {
  if (!BY_KEY.has(key)) throw new Error(`Fuente de sincronización desconocida: ${key}`);
  const previous = runnerOverrides.get(key);
  runnerOverrides.set(key, fn);
  return () => {
    if (previous) runnerOverrides.set(key, previous);
    else runnerOverrides.delete(key);
  };
}

// ── Relevancia ──────────────────────────────────────────────────────────────

function enrollmentTerm() {
  const terms = readTerms();
  return terms.next?.code ?? terms.current?.code ?? null;
}

// El carrito importa cuando hay inscripción en juego: ya hay materias adentro,
// hay una ventana que no cerró, o hay un watcher/disparo esperando algo.
function cartIsRelevant() {
  const hasRows = db.prepare('SELECT 1 FROM cart_rows LIMIT 1').get();
  if (hasRows) return true;
  const openWindow = db
    .prepare("SELECT 1 FROM enrollment_windows WHERE ends_at >= date('now', '-1 day') LIMIT 1")
    .get();
  if (openWindow) return true;
  const watching = db.prepare("SELECT 1 FROM watchers WHERE status = 'running' LIMIT 1").get();
  if (watching) return true;
  return Boolean(db.prepare('SELECT 1 FROM schedules LIMIT 1').get());
}

// ── Orden por dependencias ──────────────────────────────────────────────────
// Topológico y determinista: dos corridas con el mismo registro producen el
// mismo orden, así el log de la cola se puede leer y comparar.

export function orderedSources(keys = SOURCES.map((source) => source.key)) {
  // Las keys pueden venir del body de una request: una fuente que no existe es
  // un error explícito, no un no-op silencioso que devolvería "todo al día"
  // sobre algo que jamás se consultó.
  for (const key of keys) {
    if (!BY_KEY.has(key)) throw new Error(`Fuente de sincronización desconocida: ${key}`);
  }
  const wanted = new Set(keys);
  const ordered = [];
  const seen = new Set();
  const visit = (key, trail = []) => {
    if (seen.has(key)) return;
    if (trail.includes(key)) throw new Error(`Dependencia circular entre fuentes: ${[...trail, key].join(' → ')}`);
    const source = BY_KEY.get(key);
    if (!source) throw new Error(`Fuente de sincronización desconocida: ${key}`);
    for (const dependency of source.dependsOn) visit(dependency, [...trail, key]);
    seen.add(key);
    ordered.push(source);
  };
  for (const source of SOURCES) if (wanted.has(source.key)) visit(source.key);
  return ordered;
}

// ── Persistencia del estado por fuente ──────────────────────────────────────

function readRow(userId, key) {
  return (
    db
      .prepare(
        `SELECT last_run_at AS lastRunAt, last_success_at AS lastSuccessAt,
                last_status AS lastStatus, last_error AS lastError
         FROM sync_sources WHERE user_id = ? AND source_key = ?`
      )
      .get(userId, key) ?? null
  );
}

// Los desenlaces que una fuente puede tener guardados. Antes solo se
// persistían tres ('ok', 'error', 'paused') y los otros dos caminos salían de
// la función sin escribir nada, así que la fila conservaba el motivo de una
// corrida vieja: la base de un usuario mostraba avance en 'paused · sin sesión
// activa' cuando en realidad se había saltado porque notas falló.
export const SOURCE_STATUSES = ['ok', 'error', 'paused', 'blocked', 'skipped'];

function writeRow(userId, key, { status, error, touchRun = true }) {
  // Tres hechos distintos: cuándo se intentó, cuándo funcionó por última vez, y
  // qué error hay ahora. Un fallo actualiza el intento y el error, y deja
  // intacto el último éxito — si no, la fuente parecería fresca justo cuando
  // más falta le hace reintentar.
  //
  // `error` sin pasar deja el anterior donde estaba: una pausa por sesión no
  // puede borrar el error del parser, que es lo único que explica por qué la
  // fuente lleva nueve días sin dato nuevo. Y `touchRun: false` es para los
  // desenlaces que nunca salieron al portal: guardan su estado sin inventar un
  // intento, que es de donde sale el enfriamiento tras un fallo.
  const setError = error !== undefined;
  const successAt = status === 'ok' ? new Date().toISOString() : null;
  // Mismo formato que datetime('now'): UTC sin sufijo, que es lo que toMillis espera.
  const runAt = touchRun ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
  db.prepare(
    `INSERT INTO sync_sources (user_id, source_key, last_run_at, last_success_at, last_status, last_error)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, source_key) DO UPDATE SET
       last_run_at = COALESCE(excluded.last_run_at, sync_sources.last_run_at),
       last_success_at = COALESCE(excluded.last_success_at, sync_sources.last_success_at),
       last_status = excluded.last_status,
       last_error = CASE WHEN ? THEN excluded.last_error ELSE sync_sources.last_error END`
  ).run(userId, key, runAt, successAt, status, setError ? error : null, setError ? 1 : 0);
}

/**
 * Registra que una fuente se trajo bien, desde fuera de la cola.
 *
 * Los botones por pantalla (Notas, Avance, Horario, Carrito, Holds, ventana)
 * llaman al scraper directo y no pasan por `executeSync`, así que no escribían
 * nada acá: `sync_log` decía que Notas se actualizó hoy y `sync_sources` seguía
 * diciendo 25 de agosto, con el error de ese día pegado. Dos verdades sobre lo
 * mismo, y la que se mostraba dependía de qué campo mirara cada pantalla.
 *
 * No sustituye a la cola: el refresco sigue saliendo por el camino de siempre.
 * Lo único que hace es que el estado guardado no quede mintiendo.
 */
export function markSourceSynced(userId, key) {
  if (!BY_KEY.has(key)) throw new Error(`Fuente de sincronización desconocida: ${key}`);
  writeRow(userId, key, { status: 'ok', error: null });
}

// ── Cada cuánto se refresca lo que se scrapea ───────────────────────────────
//
// Cada fuente declara su frescura NATURAL: cada cuánto cambia el dato allá
// afuera. El avance académico no se mueve en una semana; el carrito sí cambia
// mientras mirás la pantalla.
//
// Encima de eso hay un techo global configurable: nada se queda más viejo que
// este intervalo. Es lo que hace verdadera la frase "los datos se actualizan
// cada hora" sin tener que tocar siete TTLs a mano, y es un techo y no un piso
// —el carrito sigue en diez minutos, porque el mínimo de los dos manda.
const SYNC_INTERVAL_KEY = 'sync.intervalMs';
export const DEFAULT_SYNC_INTERVAL_MS = HOUR;
export const MIN_SYNC_INTERVAL_MS = 15 * 60_000;
export const MAX_SYNC_INTERVAL_MS = 24 * HOUR;

export function syncIntervalMs() {
  // Contra null explícito: Number(null) es 0, y 0 acá significa "sin techo".
  // Sin esta guarda, no haber configurado nunca el intervalo desactivaba el
  // techo de una hora en vez de aplicarlo.
  const raw = readMeta(SYNC_INTERVAL_KEY);
  if (raw == null || raw === '') return DEFAULT_SYNC_INTERVAL_MS;
  const stored = Number(raw);
  if (!Number.isFinite(stored)) return DEFAULT_SYNC_INTERVAL_MS;
  // Cero es "sin techo": cada fuente se queda con su frescura natural. Existe
  // porque hay quien prefiere que el avance no se releva siete veces por semana
  // solo para cumplir una regla global.
  if (stored === 0) return 0;
  return Math.min(Math.max(Math.floor(stored), MIN_SYNC_INTERVAL_MS), MAX_SYNC_INTERVAL_MS);
}

export function setSyncIntervalMs(ms) {
  const value = Number(ms);
  const valid = value === 0 || (Number.isFinite(value) && value >= MIN_SYNC_INTERVAL_MS && value <= MAX_SYNC_INTERVAL_MS);
  if (!valid) {
    throw new Error(
      `El intervalo tiene que ser 0 (sin techo) o estar entre ${MIN_SYNC_INTERVAL_MS / 60_000} min y ${MAX_SYNC_INTERVAL_MS / HOUR} h`
    );
  }
  writeMeta(SYNC_INTERVAL_KEY, String(Math.floor(value)));
  return syncIntervalMs();
}

export function effectiveTtlMs(source) {
  const cap = syncIntervalMs();
  return cap > 0 ? Math.min(source.ttlMs, cap) : source.ttlMs;
}

function freshness(userId, source, now) {
  // El éxito vive en sync_log (la misma fila que alimenta el StalenessTag), no
  // en una segunda verdad que pueda desincronizarse. Las fuentes que no
  // escriben sync_log —`terms`, que es cálculo local— caen en su última corrida
  // registrada. El calendario sí escribe, y es compartido: va sin userId.
  // Frescura = último ÉXITO, nunca último intento. Un fallo no rejuvenece nada.
  const syncedAt =
    lastSync(source.key, source.shared ? {} : { userId }) ?? readRow(userId, source.key)?.lastSuccessAt ?? null;
  const ageMs = syncedAt ? now - new Date(`${syncedAt.replace(' ', 'T')}${syncedAt.endsWith('Z') ? '' : 'Z'}`).getTime() : null;
  const expired = ageMs == null || ageMs >= effectiveTtlMs(source);
  return { syncedAt, ageMs, expired };
}

/**
 * El estado completo del registro, sin tocar el portal. Es lo que pinta el
 * control global: qué fuente está fresca, cuál venció, cuál falló y por qué.
 */
export function syncState(userId, { now = Date.now() } = {}) {
  const hold = portalHold(userId);
  return {
    now: new Date(now).toISOString(),
    running: inFlight.has(userId),
    hold,
    // La pausa de la PVA es independiente de la del portal: son dos fuentes con
    // dos credenciales y una caída no arrastra a la otra.
    pvaHold: pvaHold(userId),
    interval: {
      ms: syncIntervalMs(),
      defaultMs: DEFAULT_SYNC_INTERVAL_MS,
      minMs: MIN_SYNC_INTERVAL_MS,
      maxMs: MAX_SYNC_INTERVAL_MS,
    },
    sources: SOURCES.map((source) => {
      const { syncedAt, ageMs, expired } = freshness(userId, source, now);
      const row = readRow(userId, source.key);
      const relevant = source.relevant ? source.relevant() : true;
      // El último intento falló: se respeta una espera antes de volver a salir
      // al portal. `expired` no se toca —la fuente SÍ está vencida y la UI tiene
      // que decirlo—; lo que se retrasa es el próximo intento automático.
      const lastRunMs = toMillis(row?.lastRunAt);
      const retryAt = row?.lastStatus === 'error' && lastRunMs != null ? lastRunMs + FAILURE_COOLDOWN_MS : null;
      return {
        key: source.key,
        label: source.label,
        dependsOn: source.dependsOn,
        // El TTL que de verdad rige, no el declarado: si el techo global lo
        // acorta, la UI tiene que mostrar el que se está aplicando.
        ttlMs: effectiveTtlMs(source),
        naturalTtlMs: source.ttlMs,
        needsPortal: source.needsPortal,
        needsPva: Boolean(source.needsPva),
        syncedAt,
        ageMs,
        expired,
        relevant,
        lastRunAt: row?.lastRunAt ?? null,
        lastSuccessAt: syncedAt,
        lastStatus: row?.lastStatus ?? null,
        error: row?.lastError ?? null,
        retryAt: retryAt ? new Date(retryAt).toISOString() : null,
        cooling: retryAt != null && retryAt > now,
      };
    }),
  };
}

// ── Prioridad: quién manda sobre la única sesión de Playwright ──────────────

/**
 * Por qué el refresh NO puede salir ahora mismo. Devuelve la razón o null.
 * No es cortesía: `withPage` es una fila FIFO, así que encolar un refresh
 * delante de un submit lo retrasa de verdad.
 */
// Misma costura que el runner: la prueba necesita decidir si "hay sesión" sin
// montar un vault ni loguearse contra PUCMM.
let sessionProbe = hasLiveCredentials;

export function setSessionProbe(fn) {
  const previous = sessionProbe;
  sessionProbe = fn;
  return () => {
    sessionProbe = previous;
  };
}

export function portalHold(userId) {
  const critical = scheduler.portalPriorityHold(userId);
  if (critical) return critical;
  if (!sessionProbe(userId)) return 'sin sesión activa: iniciá sesión para volver a consultar el portal';
  return null;
}

// La PVA tiene su propia credencial, así que su pausa es propia: que micampus
// esté caído no impide leer el aula, y que la PVA no esté vinculada no puede
// pausar nada de PeopleSoft. Misma costura de prueba que la sesión del portal.
let pvaProbe = hasPvaCredential;

export function setPvaProbe(fn) {
  const previous = pvaProbe;
  pvaProbe = fn;
  return () => {
    pvaProbe = previous;
  };
}

export function pvaHold(userId) {
  if (!pvaProbe(userId)) return 'la PVA no está vinculada: agregá su contraseña para consultar el aula';
  return null;
}

// Most scrapers log only their successes, and some log their own failure before
// throwing. Every failed run has to leave exactly one row, because the health
// check counts failures in a row from sync_log.
function logFailure(userId, source, error, lastLogId) {
  const logged = db
    .prepare("SELECT 1 FROM sync_log WHERE id > ? AND kind = ? AND status = 'error' LIMIT 1")
    .get(lastLogId, source.key);
  if (!logged) logSync({ userId: source.shared ? null : userId, kind: source.key, status: 'error', detail: error.message });
}

// ── La corrida ──────────────────────────────────────────────────────────────

const inFlight = new Map();

/**
 * Actualiza lo que corresponda y devuelve qué hizo con cada fuente.
 *
 * - `force`: incluye las fuentes vigentes, no solo las vencidas. No evade
 *   consentimiento ni prioridad: una inscripción en curso sigue mandando.
 * - `keys`: acota a un subconjunto (y a sus dependencias).
 *
 * Dos llamadas concurrentes comparten la MISMA promesa: diez componentes
 * pidiendo refresh producen una sola pasada.
 */
export function pendingSync(userId) {
  return inFlight.get(userId) ?? null;
}

export function runSync(userId, { force = false, keys, emit = scheduler.emitEvent } = {}) {
  const pending = inFlight.get(userId);
  if (pending) return pending;
  const run = executeSync(userId, { force, keys, emit }).finally(() => inFlight.delete(userId));
  inFlight.set(userId, run);
  return run;
}

async function executeSync(userId, { force, keys, emit }) {
  const now = Date.now();
  const results = [];
  const hold = portalHold(userId);
  const pvaPaused = pvaHold(userId);
  const failed = new Set();
  const turnedOff = pausedSources(SOURCES);

  for (const source of orderedSources(keys)) {
    const { syncedAt, expired } = freshness(userId, source, now);
    const base = { key: source.key, label: source.label, syncedAt };

    // The student turned this group off in Ajustes: never read, `force` and a
    // request by name included. Skipped keeps the last success and the last
    // error as they were, so what was read stays and nothing reads as failing.
    const off = turnedOff.get(source.key);
    if (off) {
      writeRow(userId, source.key, { status: 'skipped', touchRun: false });
      results.push({ ...base, status: 'skipped', off: off.group, reason: `apagaste ${off.label} en Ajustes` });
      continue;
    }

    // Una dependencia que falló invalida a quien depende de ella: refrescar el
    // avance contra unas notas que no se pudieron traer produce un número que
    // parece nuevo y no lo es.
    const blockedBy = source.dependsOn.find((dependency) => failed.has(dependency));
    if (blockedBy) {
      failed.add(source.key);
      const reason = `depende de ${BY_KEY.get(blockedBy).label}, que no se pudo actualizar`;
      writeRow(userId, source.key, { status: 'blocked', error: reason, touchRun: false });
      results.push({ ...base, status: 'blocked', blockedBy, reason });
      continue;
    }

    if (source.relevant && !source.relevant()) {
      // El error anterior se conserva: que hoy no aplique no borra el motivo
      // por el que la última vez que sí aplicaba no se pudo traer.
      writeRow(userId, source.key, { status: 'skipped', touchRun: false });
      results.push({ ...base, status: 'skipped', reason: 'no aplica en este momento del ciclo' });
      continue;
    }

    if (!force && !expired) {
      results.push({ ...base, status: 'fresh' });
      continue;
    }

    if (source.needsPva && pvaPaused) {
      // Sin credencial de la PVA no hay nada que consultar, pero lo que ya está
      // en base sigue sirviendo: es una pausa, no un error.
      writeRow(userId, source.key, { status: 'paused', touchRun: false });
      results.push({ ...base, status: 'paused', reason: pvaPaused });
      continue;
    }

    if (source.needsPortal && hold) {
      // Pausado no es error: el dato cacheado sigue sirviendo y la UI explica
      // qué falta para volver a consultar. El motivo de la pausa se calcula en
      // vivo (`syncState().hold`), así que no se persiste: escribirlo pisaba el
      // error del último intento real, que es el que dice qué está roto.
      writeRow(userId, source.key, { status: 'paused', touchRun: false });
      results.push({ ...base, status: 'paused', reason: hold });
      continue;
    }

    emit({ type: 'log', userId, message: `Actualizando ${source.label.toLowerCase()}…` });
    const lastLogId = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM sync_log').get().id;
    try {
      const runner = runnerOverrides.get(source.key) ?? source.run;
      const outcome = await runner({
        userId,
        emit,
        onStep: (message) => emit({ type: 'log', userId, message }),
      });
      writeRow(userId, source.key, { status: 'ok', error: null });
      results.push({
        ...base,
        status: 'updated',
        syncedAt: freshness(userId, source, Date.now()).syncedAt,
        detail: outcome?.detail ?? null,
        invalidates: source.invalidates,
      });
      // La invalidación es por evento y llega a TODAS las queries dependientes,
      // no solo a la pantalla que disparó el refresh.
      emit({ type: 'sync-source', userId, key: source.key, status: 'updated', invalidates: source.invalidates });
    } catch (err) {
      failed.add(source.key);
      writeRow(userId, source.key, { status: 'error', error: err.message });
      logFailure(userId, source, err, lastLogId);
      results.push({ ...base, status: 'error', error: err.message });
      emit({ type: 'log', userId, message: `No se pudo actualizar ${source.label.toLowerCase()}: ${err.message}` });
      emit({ type: 'sync-source', userId, key: source.key, status: 'error' });
    }
  }

  return results;
}

// ── El tick liviano ─────────────────────────────────────────────────────────
// Cada minuto se pregunta si algo venció. Casi siempre la respuesta es "no" y
// no cuesta nada: la consulta es a SQLite, no al portal.

const TICK_MS = 60_000;
// Tres ticks perdidos ya no son un tick tarde: son la laptop cerrada, el
// equipo dormido o un reboot. Se registra el gap y se hace UNA pasada.
const GAP_FACTOR = 3;

let tickTimer = null;
let lastTickAt = null;

export async function syncTick(userId, { now = Date.now(), emit = scheduler.emitEvent } = {}) {
  const previous = lastTickAt;
  lastTickAt = now;
  // El latido durable del agente. Es lo que permite medir un corte sucio: si el
  // proceso muere, el arranque siguiente sabe hasta cuándo estuvo vivo.
  recordHeartbeat(new Date(now));
  const gapMs = previous == null ? 0 : now - previous;
  const resumed = gapMs > TICK_MS * GAP_FACTOR;
  if (resumed) {
    emit({
      type: 'log',
      userId,
      message: `Se reanudó la sincronización tras ${Math.round(gapMs / 60_000)} min sin actividad; se hará una sola consulta fresca.`,
    });
  }

  const state = syncState(userId, { now });
  // Sources that do not apply are not due, so runSync never sees them. Without
  // this, a cart that broke in enrollment season would count as failing in March.
  // A source turned off in Ajustes is the same case: it is never due, and with
  // its last status left as it was the student would hear it stopped updating.
  const turnedOff = pausedSources(SOURCES);
  for (const source of state.sources) {
    if ((!source.relevant || turnedOff.has(source.key)) && source.lastStatus !== 'skipped') {
      writeRow(userId, source.key, { status: 'skipped', touchRun: false });
    }
  }
  // `cooling` deja fuera lo que acaba de fallar. Un refresco pedido a mano no
  // pasa por acá: llama a runSync con sus keys y sale al portal igual.
  // A source whose dependency is cooling waits with it: asking for it would drag
  // the dependency back to the platform on every tick, a login a minute included.
  const cooling = new Set(state.sources.filter((source) => source.cooling).map((source) => source.key));
  const waits = (key) => cooling.has(key) || BY_KEY.get(key).dependsOn.some(waits);
  const due = state.sources.filter(
    (source) => source.expired && source.relevant && !waits(source.key) && !turnedOff.has(source.key)
  );
  if (!due.length) {
    notifyHealth(userId, { now, emit });
    return { ran: false, resumed, gapMs };
  }
  // Reanudar no dispara el replay de los ticks perdidos: es la misma pasada
  // normal, que ya colapsa todo lo vencido en una sola corrida por fuente.
  const results = await runSync(userId, { keys: due.map((source) => source.key), emit });
  notifyHealth(userId, { now, emit });
  return { ran: true, resumed, gapMs, results };
}

// Runs after the pass, so a source that just recovered is not reported. The
// minutes before an enrollment pause everything on purpose and belong to that
// notice alone; the next tick checks again.
function notifyHealth(userId, { now, emit }) {
  if (scheduler.portalPriorityHold(userId, now)) return;
  checkSourceHealth(userId, { now, emit });
}

export function startSyncLoop(userId, { emit = scheduler.emitEvent } = {}) {
  if (tickTimer) return tickTimer;
  lastTickAt = Date.now();
  tickTimer = setInterval(() => {
    syncTick(userId, { emit }).catch((err) => console.warn(`[sync] tick falló: ${err.message}`));
  }, TICK_MS);
  tickTimer.unref?.();
  return tickTimer;
}

export function stopSyncLoop() {
  clearInterval(tickTimer);
  tickTimer = null;
  lastTickAt = null;
}

// Solo para pruebas: reinicia el reloj del tick sin tocar timers reales.
export function resetTickClock(at = null) {
  lastTickAt = at;
}

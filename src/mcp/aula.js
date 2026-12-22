import { submissionState } from '../shared/pva.ts';
import { resolveCycle } from './kino.js';
import * as read from './read.js';

// Lo que une las piezas del aula para las preguntas de un recordatorio: "qué
// tengo pendiente" y "qué hay de nuevo desde ayer". Las herramientas de una
// sola tabla (get_pva_due, get_pva_assignment, get_pva_forum) contestan cada
// una su parte; quien arma un recordatorio diario necesitaba cinco llamadas y
// reconstruir el estado de cada cosa, que es justo donde un agente inventa.

export const PVA_TIMEZONE = 'America/Santo_Domingo';

const DAY_SECONDS = 86_400;

// La hora como la vive el estudiante. El ISO en UTC es el dato; esto es para citarlo
// sin que nadie haga la cuenta de la zona (y se equivoque de día a las 21:00).
const localFormat = new Intl.DateTimeFormat('es-DO', {
  timeZone: PVA_TIMEZONE,
  weekday: 'long',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function localStamp(isoString) {
  if (!isoString) return null;
  const parts = Object.fromEntries(
    localFormat.formatToParts(new Date(isoString)).map((part) => [part.type, part.value])
  );
  return `${parts.weekday} ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function activityUrl(site, modname, cmid) {
  if (!site || cmid == null) return null;
  return `${site}/mod/${modname}/view.php?id=${cmid}`;
}

/**
 * Qué ciclo filtra una herramienta del aula.
 *
 *   'all'      sin filtro: todas las aulas que la PVA sigue devolviendo.
 *   un STRM    solo las aulas de ese ciclo (el STRM sale del nombre del aula).
 *   nada       el ciclo que corre hoy y, entre ciclos, el próximo: la misma
 *              regla que usan get_overview y get_schedule.
 */
export function resolvePvaScope(term, now) {
  if (term === 'all') return { term: null, label: 'todos los ciclos', defaulted: false };
  if (term) return { term: String(term), label: `ciclo ${term}`, defaulted: false };
  const cycle = resolveCycle(now);
  const target = cycle.current ?? cycle.next;
  const code = target?.code ?? null;
  if (!code) return { term: null, label: 'todos los ciclos (no hay ciclo resuelto contra hoy)', defaulted: true };
  return {
    term: code,
    label: `ciclo ${code}${cycle.current ? ' (el actual)' : ' (el próximo: hoy cae entre ciclos)'}`,
    defaulted: true,
  };
}

/**
 * Las aulas con su ciclo y, cuando se puede, la materia de MiCampus a la que
 * corresponden. El enlace es por número de clase dentro del mismo ciclo, que
 * es exactamente lo que el nombre del aula codifica.
 */
export function courseIndex() {
  const enrolled = new Map();
  for (const course of read.readEnrollments(read.LOCAL_USER_ID)) {
    for (const section of course.sections) {
      if (section.classNbr) enrolled.set(`${course.term}:${section.classNbr}`, course);
    }
  }
  const index = new Map();
  for (const course of read.pvaCourses()) {
    const match = course.term && course.classNbr ? enrolled.get(`${course.term}:${course.classNbr}`) : null;
    index.set(course.courseId, {
      ...course,
      micampus: match ? { code: match.code, title: match.title, status: match.status } : null,
    });
  }
  return index;
}

export function inScope(scope, index, courseId) {
  if (!scope.term) return true;
  const course = index.get(courseId);
  // Un aula que la PVA ya no devuelve no tiene ciclo conocido: se deja pasar
  // en vez de esconder una tarea que puede seguir viva.
  if (!course || course.term == null) return true;
  return course.term === scope.term;
}

function courseRef(index, courseId, fallbackShortname = null) {
  const course = index.get(courseId);
  return {
    courseId: courseId ?? null,
    courseShortname: course?.shortname ?? fallbackShortname ?? null,
    courseName: course ? course.fullname.replace(/^\S+\s*-\s*/, '') : null,
    term: course?.term ?? null,
    micampusCode: course?.micampus?.code ?? null,
  };
}

function assignmentStatus(row, inaccessible, nowSeconds) {
  // Una entrega ya registrada manda: el "sin acceso" suele llegar después,
  // cuando el profesor restringe la actividad al cerrar el ciclo.
  if (row.status === 'submitted') return row.gradingStatus === 'graded' ? 'entregada_calificada' : 'entregada';
  if (inaccessible.has(row.cmid)) return 'sin_acceso';
  if (!row.status) return 'desconocido';
  const state = submissionState({
    duedate: row.duedate ?? null,
    cutoffdate: row.cutoffdate ?? null,
    extensionAt: row.extensionAt ?? null,
    submissionDrafts: 0,
    status: row.status,
    submittedAt: row.submittedAt ?? null,
    canEdit: false,
    gradingStatus: row.gradingStatus ?? null,
    nowSeconds,
  });
  if (state.submitted) return state.graded ? 'entregada_calificada' : 'entregada';
  if (state.closedForever) return 'cerrada_sin_entregar';
  if (state.isOverdue) return 'vencida_acepta_tarde';
  return 'pendiente';
}

/**
 * Todo lo que tiene fecha en el aula dentro de la ventana, con su estado.
 * La ventana mira hacia atrás también: lo vencido y sin entregar es
 * exactamente lo que un recordatorio no puede olvidar.
 */
export function pendingWork({ days, overdueDays, term, includeDone, now }) {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const from = nowSeconds - overdueDays * DAY_SECONDS;
  const to = nowSeconds + days * DAY_SECONDS;
  const scope = resolvePvaScope(term, now);
  const index = courseIndex();
  const site = read.pvaSiteUrl();
  const inaccessible = new Set(read.pvaInaccessible().map((row) => row.cmid));
  const participation = read.pvaForumParticipation();
  const items = [];

  for (const row of read.pvaAssignmentsWithStatus()) {
    const due = row.extensionAt ?? row.duedate;
    if (due == null || due < from || due > to) continue;
    if (!inScope(scope, index, row.courseId)) continue;
    const status = assignmentStatus(row, inaccessible, nowSeconds);
    items.push({
      id: `cmid:${row.cmid}`,
      kind: 'tarea',
      ...courseRef(index, row.courseId, row.courseShortname),
      title: row.name,
      opensAt: read.pvaIso(row.opensAt),
      dueAt: read.pvaIso(due),
      dueLocal: localStamp(read.pvaIso(due)),
      cutoffAt: read.pvaIso(row.cutoffdate),
      status,
      url: activityUrl(site, 'assign', row.cmid),
      assignmentId: row.assignmentId,
      cmid: row.cmid,
    });
  }

  for (const forum of read.pvaForumsWithDueDate()) {
    if (forum.duedate < from || forum.duedate > to) continue;
    if (!inScope(scope, index, forum.courseId)) continue;
    let status;
    if (participation.mine.has(forum.forumId)) status = 'respondido_por_mi';
    else if (!participation.synced.has(forum.forumId) && forum.numDiscussions > 0) status = 'desconocido';
    else if (forum.cutoffdate && forum.cutoffdate < nowSeconds) status = 'cerrado_sin_responder';
    else if (forum.duedate < nowSeconds) status = 'vencido_sin_responder';
    else status = 'pendiente';
    items.push({
      id: `cmid:${forum.cmid}`,
      kind: 'foro',
      ...courseRef(index, forum.courseId, forum.courseShortname),
      title: forum.name,
      opensAt: null,
      dueAt: read.pvaIso(forum.duedate),
      dueLocal: localStamp(read.pvaIso(forum.duedate)),
      cutoffAt: forum.cutoffdate ? read.pvaIso(forum.cutoffdate) : null,
      status,
      url: activityUrl(site, 'forum', forum.cmid),
      assignmentId: null,
      cmid: forum.cmid,
    });
  }

  for (const quiz of read.pvaQuizzes()) {
    const anchor = quiz.closesAt ?? quiz.opensAt;
    if (anchor == null || anchor < from || anchor > to) continue;
    if (!inScope(scope, index, quiz.courseId)) continue;
    let status;
    if (quiz.completionRule === 1 && quiz.completionState === 1) status = 'hecho';
    else if (quiz.opensAt && quiz.opensAt > nowSeconds) status = 'por_abrir';
    else if (quiz.closesAt && quiz.closesAt < nowSeconds) status = quiz.completionRule === 1 ? 'cerrado_sin_hacer' : 'cerrado';
    else status = quiz.completionRule === 1 ? 'abierto_sin_hacer' : 'abierto';
    items.push({
      id: `cmid:${quiz.cmid}`,
      kind: 'cuestionario',
      ...courseRef(index, quiz.courseId, quiz.courseShortname),
      title: quiz.name,
      opensAt: read.pvaIso(quiz.opensAt),
      dueAt: read.pvaIso(quiz.closesAt),
      dueLocal: localStamp(read.pvaIso(quiz.closesAt)),
      cutoffAt: null,
      status,
      url: activityUrl(site, 'quiz', quiz.cmid),
      assignmentId: null,
      cmid: quiz.cmid,
    });
  }

  const DONE = new Set(['entregada', 'entregada_calificada', 'respondido_por_mi', 'hecho']);
  const visible = includeDone ? items : items.filter((item) => !DONE.has(item.status));
  visible.sort((a, b) => (a.dueAt ?? a.opensAt ?? '').localeCompare(b.dueAt ?? b.opensAt ?? ''));

  return {
    scope,
    window: { from: read.pvaIso(from), to: read.pvaIso(to), timezone: PVA_TIMEZONE },
    items: visible,
    hiddenDone: items.length - visible.length,
    counts: {
      unknownStatus: visible.filter((item) => item.status === 'desconocido').length,
      noAccess: visible.filter((item) => item.status === 'sin_acceso').length,
      quizzesWithoutTracking: items.filter(
        (item) => item.kind === 'cuestionario' && (item.status === 'abierto' || item.status === 'cerrado')
      ).length,
    },
    hiddenCourses: [...index.values()].filter(
      (course) => course.hiddenInDashboard && (!scope.term || course.term == null || course.term === scope.term)
    ),
  };
}

// Las alertas del sync guardan una ruta de la app web (/aula/tarea/123), que
// fuera de mikampus no abre nada. Se traduce a la actividad en la PVA cuando la
// llave lo permite.
function alertUrl(site, alert, index) {
  if (alert.url && /^https?:/.test(alert.url)) return alert.url;
  const [kind, rest] = String(alert.subjectKey ?? '').split(':');
  // Un material nuevo es un cmid sin tipo: la página del curso con el ancla
  // del módulo abre en el lugar exacto sea recurso, página o carpeta.
  if (kind === 'cmid' && site && alert.courseId != null) return `${site}/course/view.php?id=${alert.courseId}#module-${rest}`;
  if (kind === 'assign') {
    const cmid = read.pvaAssignmentCmid(read.LOCAL_USER_ID, Number(rest));
    return activityUrl(site, 'assign', cmid);
  }
  if (kind === 'gradeitem' && site && alert.courseId != null) return `${site}/grade/report/user/index.php?id=${alert.courseId}`;
  return site && alert.courseId != null && index.has(alert.courseId) ? `${site}/course/view.php?id=${alert.courseId}` : null;
}

const ALERT_KIND = {
  tarea_nueva: 'tarea_nueva',
  tarea_por_vencer: 'tarea_por_vencer',
  nota_publicada: 'nota_publicada',
  material_nuevo: 'material_nuevo',
  anuncio: 'anuncio',
};

/**
 * Lo nuevo desde una fecha: anuncios del profesor con su texto, y lo que el
 * sync marcó como nuevo (tareas, notas, materiales, avisos de vencimiento).
 */
export function newsSince({ since, term, limit, now }) {
  const sinceSeconds = Math.floor(since.getTime() / 1000);
  const scope = resolvePvaScope(term, now);
  const index = courseIndex();
  const site = read.pvaSiteUrl();

  const announcements = read
    .pvaAnnouncementPosts(read.LOCAL_USER_ID, { since: sinceSeconds, limit })
    .filter((post) => inScope(scope, index, post.courseId))
    .map((post) => ({
      kind: 'anuncio',
      ...courseRef(index, post.courseId, post.courseShortname),
      postId: post.postId,
      discussionId: post.discussionId,
      isReply: post.parentId != null,
      subject: post.subject ?? null,
      author: post.author ?? null,
      at: read.pvaIso(post.modifiedAt ?? post.createdAt),
      atLocal: localStamp(read.pvaIso(post.modifiedAt ?? post.createdAt)),
      text: post.text ?? '',
      url: site ? `${site}/mod/forum/discuss.php?d=${post.discussionId}#p${post.postId}` : null,
    }));

  const alerts = read
    .pvaAlerts(read.LOCAL_USER_ID, { since: sinceSeconds, limit })
    .filter((alert) => alert.kind !== 'anuncio' || announcements.length === 0)
    .filter((alert) => inScope(scope, index, alert.courseId))
    .map((alert) => ({
      kind: ALERT_KIND[alert.kind] ?? alert.kind,
      ...courseRef(index, alert.courseId, alert.courseShortname),
      title: alert.title,
      at: read.pvaIso(alert.occurredAt),
      atLocal: localStamp(read.pvaIso(alert.occurredAt)),
      url: alertUrl(site, alert, index),
    }));

  return { scope, since: since.toISOString(), announcements, changes: alerts };
}

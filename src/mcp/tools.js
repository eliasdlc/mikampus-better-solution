import crypto from 'node:crypto';
import { z } from 'zod';
import { feasibilityForGoal, projectFinalGpa, summarizeGrades, termSortKey } from '../shared/gpa.ts';
import { computeInsights } from '../shared/insights.ts';
import { meetingSetsOverlap } from '../shared/meetings.ts';
import { recommendCourses } from '../shared/recommend.ts';
import { resolveTermPhase, TERM_EVENT_LABELS } from '../shared/termPhase.ts';
import { calendarEventsForTerm } from '../shared/calendarPhases.ts';
import { careerSummary } from '../shared/trajectory.ts';
import {
  blockersEnvelopeSchema,
  upcomingEnvelopeSchema,
  pvaCoursesEnvelopeSchema,
  pvaDueEnvelopeSchema,
  pvaAssignmentEnvelopeSchema,
  pvaGradesEnvelopeSchema,
  pvaAnnouncementsEnvelopeSchema,
  pvaSectionsEnvelopeSchema,
  pvaSearchEnvelopeSchema,
  pvaFileEnvelopeSchema,
  pvaForumEnvelopeSchema,
  pendingEnvelopeSchema,
  pvaNewsEnvelopeSchema,
} from '../shared/mcp.ts';
import { areaOfLoggedAction, own } from '../shared/permissions.ts';
import { completionLabel, submissionState } from '../shared/pva.ts';
import { agentState, expandBlocks, getBlockers, getUpcoming, localDate, resolveCycle } from './kino.js';
import { MATRICULA } from '../diagnostics.js';
import { htmlToText } from '../moodle/extract.js';
import { connectionMode } from './db.js';
import * as read from './read.js';
import { mayReadSync, withinScope } from './scope.js';
import { courseIndex, inScope, localStamp, newsSince, pendingWork, PVA_TIMEZONE, resolvePvaScope } from './aula.js';

// Las herramientas de LECTURA del servidor MCP.
//
// Están mapeadas a preguntas y no a tablas: "cómo voy", "qué tengo esta
// semana", "qué puedo inscribir", "qué me está frenando". Una herramienta por
// tabla obligaría al agente a hacer seis llamadas y a reconstruir el modelo
// académico él mismo, que es exactamente donde inventaría.
//
// Todas devuelven el mismo sobre (src/shared/mcp.ts): data, freshness (qué tan
// viejo es lo que estás leyendo), warnings (qué tiene de sospechoso) y unknown
// (qué NO se sabe y por qué). El último es lo que hace imposible el placeholder.

// El catálogo no entra acá: su barrido es manual o nocturno y opcional, así que
// estaría "viejo" en toda respuesta aunque no tenga nada que ver con la
// pregunta. Lo declaran las herramientas que lo usan (find_courses,
// suggest_load, get_degree_progress), junto con si el ciclo se barrió.
const ALL_DATASETS = ['mySchedule', 'cart', 'grades', 'advisement', 'holds', 'enrollmentWindows'];

// Las fechas del calendario académico que PeopleSoft simplemente no publica.
// Salen nombradas en cada respuesta de ciclo para que un agente diga "no lo sé"
// en vez de estimar una fecha de retiro que nadie escribió nunca.
const PORTAL_SILENT_ON =
  'PeopleSoft no publica esta fecha: vive en el calendario académico de PUCMM, fuera del portal. get_cycle la trae cuando el calendario publicado la tiene.';

function envelope({ data, summary, freshness = [], warnings = [], unknown = [], now }) {
  return {
    summary,
    payload: {
      asOf: now.toISOString(),
      data,
      freshness,
      warnings,
      unknown,
    },
  };
}

function creditsOf(course) {
  return course.units ?? 0;
}

// ── 1. get_overview ────────────────────────────────────────────────────────

// hasSchedule says in which terms the student has courses, so it is schedule.
function visibleCycle(scope, now) {
  const resolved = resolveCycle(now);
  if (scope.may('schedule')) return resolved;
  const visible = (term) => {
    if (!term) return null;
    const { hasSchedule: _left, ...rest } = term;
    return rest;
  };
  return { terms: resolved.terms.map(visible), current: visible(resolved.current), next: visible(resolved.next) };
}

function overview({ now, scope }) {
  const profile = read.readProfile();
  const account = read.accountState();
  const cycle = visibleCycle(scope, now);
  const target = cycle.current ?? cycle.next;
  const maySchedule = scope.may('schedule');
  const mayGrades = scope.may('tasks_grades');
  const enrolledRows = maySchedule && target ? read.readEnrollments(read.LOCAL_USER_ID, target.term) : [];
  const enrolled = enrolledRows.filter((course) => course.status === 'enrolled');
  const enrolledCredits = enrolled.reduce((total, course) => total + creditsOf(course), 0);
  const summary = mayGrades
    ? summarizeGrades(read.readGrades().map((row) => ({ grade: row.grade, units: row.credits, status: row.status })))
    : null;
  const tree = read.readRequirementTree();
  const holds = read.readHolds();
  const agent = agentState();
  const sourceProblems = read
    .readSourceProblems({ now: now.getTime() })
    .filter((problem) => mayReadSync(scope, problem.key));

  const data = {
    account: { hasAccount: account.hasAccount, lastLoginAt: account.lastLoginAt },
    profile: profile
      ? {
          career: profile.career,
          pensumNo: profile.pensumNo,
          planLabel: profile.planLabel,
          cohortStartTerm: profile.cohortStartTerm,
        }
      : null,
    cycle: { current: cycle.current, next: cycle.next },
    ...(maySchedule && {
      enrolled: enrolled.map((course) => ({
        code: course.code,
        title: course.title,
        units: course.units,
        components: course.sections.map((section) => `${section.component ?? '?'} ${section.section ?? ''}`.trim()),
      })),
      enrolledCredits,
    }),
    ...(summary && {
      gpa: { value: summary.gpa, unitsTowardGpa: summary.unitsTowardGpa, unitsPassed: summary.unitsPassed },
    }),
    remainingCredits: tree?.units?.needed ?? null,
    holds: { total: holds.length, blocking: holds.filter((hold) => hold.severity === 'blocking').length },
    agent,
    sourceProblems,
  };

  const text = [
    profile?.career ? `Carrera ${profile.career} (pénsum ${profile.pensumNo ?? 'desconocido'}).` : 'Perfil sin sincronizar.',
    target
      ? `Ciclo ${target.label ?? target.term}${cycle.current ? ' (el actual)' : ' (el próximo: hoy cae entre ciclos)'}${maySchedule ? `: ${enrolled.length} materia(s), ${enrolledCredits} crédito(s)` : ''}.`
      : 'No hay un ciclo resuelto contra hoy.',
    summary &&
      (summary.gpa === null ? 'Sin índice: no hay créditos calificados.' : `Índice ${summary.gpa.toFixed(3)} sobre ${summary.unitsTowardGpa} créditos.`),
  ]
    .filter(Boolean)
    .join(' ');

  return envelope({
    data,
    summary: text,
    freshness: read.freshnessFor(ALL_DATASETS, { now: now.getTime() }),
    warnings: [
      ...read.termIntegrityWarnings(),
      ...sourceProblems.map(({ detail }) => ({ kind: 'fuente_atrasada', detail })),
    ],
    unknown: [
      ...(tree ? [] : [{ kind: 'avance_del_pensum', reason: 'El informe de avance nunca se sincronizó.' }]),
      ...enrollmentGaps(enrolledRows),
    ],
    now,
  });
}

// ── 2. get_cycle ───────────────────────────────────────────────────────────

// Las ventanas conocidas de un ciclo, en el vocabulario de shared/termPhase.ts.
// term_events es la tabla canónica, pero puede no existir todavía en una base
// instalada; cuando falta la fecha de inscripción se toma de enrollment_windows,
// que es el mismo hecho del portal escrito por el scraper viejo.
//
// La tercera fuente es el calendario académico público de PUCMM, que mikampus ya
// raspa (src/academicCalendar.js) y que es el único lugar donde viven las
// fechas de modificación, retiro y notas. Se proyecta con el mismo traductor
// que usa la app (shared/calendarPhases.ts), así el MCP y la pantalla de Inicio
// no pueden contestar fechas distintas. Precedencia, de menos a más específica:
// calendario, ventana del portal, lo que el estudiante cargó a mano.
function eventsForTerm(termId, termWindow = { startDate: null, endDate: null }) {
  const byEvent = new Map();
  const code = /^\d{4}$/.test(String(termId)) ? String(termId) : null;
  for (const hit of calendarEventsForTerm(read.readAcademicCalendar(), { termCode: code, termWindow })) {
    byEvent.set(`Regular Academic Session|${hit.event}`, {
      event: hit.event,
      session: 'Regular Academic Session',
      startsOn: hit.startsOn,
      endsOn: hit.endsOn,
      source: 'calendario',
      sourceNote: hit.title,
    });
  }
  for (const row of read.readTermEvents().filter((entry) => entry.termCode === termId)) {
    byEvent.set(`${row.session}|${row.event}`, {
      event: row.event,
      session: row.session,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      source: row.source,
      sourceNote: row.sourceNote,
    });
  }
  let events = [...byEvent.values()];

  // La ventana que el portal publica para tu cuenta le gana a la del
  // calendario institucional: es la misma etapa, dicha para vos.
  const windows = read.readEnrollmentWindows().filter((row) => row.termCode === termId);
  const typedByHand = events.some((event) => event.event === 'inscripcion-regular' && event.source === 'usuario');
  if (!typedByHand && windows.length) {
    events = events.filter((event) => event.event !== 'inscripcion-regular');
    for (const window of windows) {
      events.push({
        event: 'inscripcion-regular',
        session: window.session,
        startsOn: window.startsAt ? window.startsAt.slice(0, 10) : null,
        endsOn: window.endsAt ? window.endsAt.slice(0, 10) : null,
        source: 'portal',
        sourceNote: 'enrollment-dates',
      });
    }
  }
  return events;
}

function cycle({ term, now, scope }) {
  const resolved = visibleCycle(scope, now);
  const target = term
    ? resolved.terms.find((entry) => entry.term === term || entry.code === term || entry.label === term) ?? null
    : resolved.current ?? resolved.next;

  if (!target) {
    return envelope({
      data: { terms: resolved.terms, current: null, next: null, phase: null },
      summary: 'No hay ningún ciclo que contenga a hoy ni uno próximo con fechas conocidas.',
      freshness: read.freshnessFor(['mySchedule', 'enrollmentWindows'], { now: now.getTime() }),
      warnings: read.termIntegrityWarnings(),
      unknown: [{ kind: 'ciclo_actual', reason: 'Ningún ciclo guardado tiene fechas que contengan a hoy.' }],
      now,
    });
  }

  const termWindow = { startDate: target.startDate, endDate: target.endDate };
  const events = eventsForTerm(target.term, termWindow);
  const phase = resolveTermPhase(events, termWindow, now);
  const calendar = read.readAcademicCalendar();
  const today = localDate(now);
  const horizon = localDate(new Date(now.getTime() + 120 * DAY_MS));
  // Las fechas institucionales que vienen, en crudo y con su título: pagos,
  // asuetos, preinscripción, exámenes I/E. Ninguna es una etapa del ciclo, y
  // todas son un recordatorio.
  const academicDates = calendar
    .filter((row) => row.endsOn >= today && row.startsOn <= horizon)
    .map((row) => ({ title: row.title, startsOn: row.startsOn, endsOn: row.endsOn, url: row.url ?? null }));

  return envelope({
    data: {
      terms: resolved.terms,
      current: resolved.current,
      next: resolved.next,
      term: target,
      phase,
      events,
      academicDates,
    },
    summary: `Ciclo ${target.label ?? target.term}${term ? '' : resolved.current ? ' (el actual)' : ' (el próximo: hoy cae entre ciclos)'}: etapa ${phase.phase} (${phase.confidence})${
      phase.daysLeft === null ? '' : `, quedan ${phase.daysLeft} día(s)`
    }. ${events.length} fecha(s) de etapa conocidas, ${academicDates.length} fecha(s) del calendario académico en los próximos 120 días.`,
    freshness: read.freshnessFor(['mySchedule', 'enrollmentWindows', 'academicCalendar'], { now: now.getTime() }),
    warnings: read.termIntegrityWarnings(),
    // Cada etapa sin fecha se nombra: el agente sabe qué preguntas no puede
    // contestar en vez de estimar una fecha de retiro que nadie publicó.
    unknown: phase.missing.map((event) => ({
      kind: event,
      reason: calendar.length
        ? `${TERM_EVENT_LABELS[event]} no aparece en el calendario académico publicado para este ciclo, ni la cargó nadie a mano. ${PORTAL_SILENT_ON}`
        : `${TERM_EVENT_LABELS[event]} no tiene fecha cargada y el calendario académico nunca se leyó. ${PORTAL_SILENT_ON}`,
    })),
    now,
  });
}

// ── 3. get_schedule ────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

// Lo que falta de cada materia inscrita, nombrado. Mi Horario (la pantalla de
// la que sale la inscripción) no publica ni el número de sección ni el
// profesor: los dos se completan cruzando el número de clase con el catálogo,
// y una materia cuyo catálogo nunca se barrió para ese ciclo se queda sin
// ellos. Un null ahí es "no se sabe", nunca "no tiene profesor".
// "Staff" es lo que PeopleSoft escribe cuando la sección todavía no tiene
// profesor asignado: no es un nombre, y citarlo como profesor es inventar uno.
export function knownInstructor(name) {
  const clean = String(name ?? '').trim();
  return clean && !/^(staff|tba|por asignar)$/i.test(clean) ? clean : null;
}

function enrollmentGaps(courses) {
  const unknown = [];
  for (const course of courses.filter((entry) => entry.status === 'enrolled')) {
    const sinSeccion = course.sections.filter((section) => section.section == null);
    const sinProfesor = course.sections.filter((section) => !knownInstructor(section.instructor));
    const asignacionPendiente = sinProfesor.some((section) => section.instructor);
    if (sinSeccion.length || sinProfesor.length) {
      unknown.push({
        kind: `seccion_y_profesor:${course.code}`,
        reason: asignacionPendiente && !sinSeccion.length
          ? `${course.code}: el portal publica "${sinProfesor[0].instructor}" como profesor, que es como PeopleSoft dice "todavía sin asignar". No es un nombre.`
          : `${course.code}: Mi Horario no publica ${sinSeccion.length ? 'la sección' : ''}${sinSeccion.length && sinProfesor.length ? ' ni ' : ''}${sinProfesor.length ? 'el profesor' : ''}, y el catálogo local de ese ciclo no tiene la clase ${course.sections.map((section) => section.classNbr).join('/')} para completarlo. No es que no tenga: no se sabe.`,
      });
    }
    if (course.sections.every((section) => section.meetings.every((meeting) => !meeting.start))) {
      unknown.push({
        kind: `horario_sin_hora:${course.code}`,
        reason: `${course.code}: el portal no publicó día ni hora para esta materia (puede ser práctica, tesis o virtual sin horario).`,
      });
    }
  }
  return unknown;
}

function schedule({ term, from, to, now }) {
  const resolved = resolveCycle(now);
  const target = term
    ? resolved.terms.find((entry) => entry.term === term || entry.label === term) ?? null
    : resolved.current ?? resolved.next;
  const fromIso = from ?? localDate(now);
  const toIso = to ?? localDate(new Date(now.getTime() + 7 * DAY_MS));

  const courses = target ? read.readEnrollments(read.LOCAL_USER_ID, target.term) : [];
  const blocks = expandBlocks(courses.filter((entry) => entry.status === 'enrolled'), fromIso, toIso);

  // La próxima clase se compara contra la hora LOCAL: "qué tengo ahora" es una
  // pregunta del reloj del estudiante, no del reloj UTC.
  const nowStamp = `${localDate(now)}${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const next = blocks.find((block) => `${block.date}${block.start}` >= nowStamp) ?? null;

  const enrolled = courses.filter((entry) => entry.status === 'enrolled');
  const which = target
    ? `Ciclo ${target.label ?? target.term}${term ? '' : resolved.current ? ' (el actual)' : ' (el próximo: hoy cae entre ciclos)'}, ${enrolled.length} materia(s) inscrita(s). `
    : '';
  const startsLater = !next && target?.startDate && target.startDate > toIso ? ` Las clases de ese ciclo empiezan el ${target.startDate}.` : '';

  return envelope({
    data: {
      term: target?.term ?? null,
      termLabel: target?.label ?? null,
      termStartDate: target?.startDate ?? null,
      from: fromIso,
      to: toIso,
      enrolled: enrolled.map((course) => ({
        code: course.code,
        title: course.title,
        units: course.units,
        sections: course.sections.map((section) => ({
          classNbr: section.classNbr,
          component: section.component,
          section: section.section,
          instructor: section.instructor,
          meetings: section.meetings,
        })),
      })),
      blocks,
      nextClass: next,
    },
    summary: next
      ? `${which}${blocks.length} bloque(s) entre ${fromIso} y ${toIso}. Próxima clase: ${next.courseCode} el ${next.date} a las ${next.start}.`
      : `${which}${blocks.length} bloque(s) entre ${fromIso} y ${toIso}. No queda ninguna clase en ese rango.${startsLater}`,
    freshness: read.freshnessFor(['mySchedule'], { now: now.getTime() }),
    warnings: read.termIntegrityWarnings(),
    unknown: courses.length === 0 ? [{ kind: 'horario', reason: 'No hay inscripciones guardadas para ese ciclo.' }] : enrollmentGaps(courses),
    now,
  });
}

// ── 4. get_academics ───────────────────────────────────────────────────────

function academics({ includeCourses, now, scope }) {
  const rows = read.readGrades();
  const graded = rows.map((row) => ({ grade: row.grade, units: row.credits, status: row.status }));
  const summary = summarizeGrades(graded);

  const byTerm = new Map();
  for (const row of rows) {
    const list = byTerm.get(row.term) ?? [];
    list.push(row);
    byTerm.set(row.term, list);
  }
  const termSummaries = [...byTerm.entries()]
    .map(([term, list]) => {
      const termGpa = summarizeGrades(list.map((row) => ({ grade: row.grade, units: row.credits, status: row.status })));
      return { term, sortKey: termSortKey(term), gpa: termGpa.gpa, unitsTowardGpa: termGpa.unitsTowardGpa };
    })
    .sort((a, b) => (a.sortKey ?? '').localeCompare(b.sortKey ?? ''));

  const insights = computeInsights(
    termSummaries,
    rows.map((row) => ({
      code: row.courseCode ?? '',
      subject: row.subject ?? '',
      term: row.term,
      grade: row.grade,
      units: row.credits,
      status: row.status,
    }))
  );

  // The verdict of a goal and the projection count the credits the plan still
  // needs, which are curriculum_enrollment.
  const mayPlan = scope.may('curriculum_enrollment');
  const remainingCredits = mayPlan ? read.readRequirementTree()?.units?.needed ?? 0 : 0;
  const goals = read.readGoals().map((goal) => ({
    id: goal.id,
    kind: goal.kind,
    target: goal.target,
    deadlineTerm: goal.deadlineTerm,
    ...(mayPlan && { feasibility: goal.kind === 'gpa' ? feasibilityForGoal(summary, remainingCredits, goal.target) : null }),
  }));

  const data = {
    summary,
    termSummaries,
    insights,
    goals,
    ...(mayPlan && {
      projection: summary.unitsTowardGpa > 0 || remainingCredits > 0 ? projectFinalGpa(summary, remainingCredits) : null,
    }),
    courses: includeCourses ? rows : undefined,
  };

  return envelope({
    data,
    summary:
      summary.gpa === null
        ? 'No hay créditos calificados: no hay índice todavía.'
        : `Índice ${summary.gpa.toFixed(3)} sobre ${summary.unitsTowardGpa} créditos, ${termSummaries.length} ciclo(s) con notas.`,
    freshness: read.freshnessFor(['grades', 'advisement'], { now: now.getTime() }),
    warnings: read.termIntegrityWarnings(),
    unknown: mayPlan && remainingCredits === 0 ? [{ kind: 'creditos_faltantes', reason: 'El avance del pénsum no está sincronizado.' }] : [],
    now,
  });
}

// ── 5. get_degree_progress ─────────────────────────────────────────────────

function flattenGroups(node, out = []) {
  out.push(node);
  for (const child of node.children) flattenGroups(child, out);
  return out;
}

// The catalog of a term that was never swept only holds the sections that came
// in with the student's schedule, cart or watcher, so listing it would name the
// enrolled courses. Without `schedule` those sections stay out.
function catalogSections(scope, term, codes = null) {
  const sections = read.readSections(term, codes);
  if (read.lastSync('catalog', { term }) || scope.may('schedule')) return sections;
  const enrolled = new Set(
    read.readEnrollments(read.LOCAL_USER_ID, term).flatMap((course) => course.sections.map((section) => section.classNbr))
  );
  return sections.filter((section) => !enrolled.has(section.classNbr));
}

function degreeProgress({ status, term, now, scope }) {
  const tree = read.readRequirementTree();
  if (!tree) {
    return envelope({
      data: { groups: [], totals: null, career: null },
      summary: 'El informe de avance nunca se sincronizó: no hay árbol de pénsum que leer.',
      freshness: read.freshnessFor(['advisement'], { now: now.getTime() }),
      warnings: [],
      unknown: [{ kind: 'avance_del_pensum', reason: 'Nunca se leyó el informe de avance del portal.' }],
      now,
    });
  }

  const resolved = resolveCycle(now);
  const planningTerm = term ?? resolved.current?.term ?? resolved.next?.term ?? null;
  const offered = new Set(planningTerm ? catalogSections(scope, planningTerm).map((section) => section.code) : []);

  const groups = flattenGroups(tree)
    .filter((group) => group.kind === 'periodo' || group.kind === 'electiva' || group.kind === 'obligatorios')
    .filter((group) => (status === 'pending' ? !group.satisfied : true))
    .map((group) => ({
      label: group.label,
      kind: group.kind,
      year: group.year,
      period: group.period,
      satisfied: group.satisfied,
      unitsTaken: group.units.taken,
      unitsNeeded: group.units.needed,
      coursesNeeded: group.courses.needed,
      pending: group.items
        .filter((item) => (status === 'pending' ? item.status === 'pending' : true))
        .map((item) => ({
          code: item.code,
          title: item.title,
          units: item.units,
          isCandidate: item.isCandidate,
          offered: offered.has(item.code),
        })),
    }));

  const career = careerSummary(tree, {
    cohortStartTerm: read.readProfile()?.cohortStartTerm ?? null,
    currentTermLabel: resolved.current?.label ?? null,
  });

  return envelope({
    data: {
      term: planningTerm,
      totals: { unitsTaken: tree.units.taken, unitsNeeded: tree.units.needed, unitsRequired: tree.units.required },
      career,
      groups,
    },
    summary: `Faltan ${tree.units.needed ?? '?'} crédito(s) en ${groups.filter((group) => !group.satisfied).length} bloque(s) sin satisfacer.`,
    freshness: read.freshnessFor(['advisement', 'catalog'], { now: now.getTime() }),
    warnings: [],
    unknown: planningTerm
      ? []
      : [{ kind: 'oferta_del_ciclo', reason: 'Sin ciclo de planificación no se puede decir qué materia se oferta.' }],
    now,
  });
}

// ── 6. find_courses ────────────────────────────────────────────────────────

function groupSections(sections) {
  const byCourse = new Map();
  for (const section of sections) {
    const course = byCourse.get(section.code) ?? {
      courseId: section.courseId,
      code: section.code,
      subject: section.subject,
      catalogNbr: section.catalogNbr,
      title: section.title,
      credits: section.credits,
      career: section.career,
      sections: [],
    };
    course.sections.push(section);
    byCourse.set(section.code, course);
  }
  return [...byCourse.values()];
}

// La frescura de "catalog" es global y engaña: dice cuándo se barrió el
// catálogo de CUALQUIER ciclo. Lo que importa al planificar es si el ciclo que
// se mira se barrió alguna vez. El barrido completo es la operación más cara
// contra el portal y por eso no corre solo: el cron nocturno (src/cron.js)
// está apagado salvo que CATALOG_CRON_AT lo prenda, y entonces rota un subject
// por noche. Sin barrido, las secciones que hay de ese ciclo son solo las que
// trajeron tu horario, tu carrito o un vigilante.
function catalogCoverage(scope, term) {
  const lastForTerm = read.lastSync('catalog', { term });
  if (lastForTerm) {
    return {
      warnings: [],
      note: `El catálogo de ${term} se barrió por última vez el ${lastForTerm} (UTC).`,
    };
  }
  const sections = catalogSections(scope, term).length;
  return {
    warnings: [
      {
        kind: 'catalogo_sin_barrer',
        detail: `El catálogo del ciclo ${term} nunca se barrió completo: las ${sections} sección(es) que hay salen de tu horario, tu carrito o un vigilante de cupo, no de la oferta entera. Que una materia no aparezca no significa que no se oferte. El barrido programado está apagado salvo que mikampus corra con CATALOG_CRON_AT; también se puede barrir a mano desde la app.`,
      },
    ],
    note: null,
  };
}

function findCourses({ term, codes, query, onlyPending, fitsSchedule, maxResults, now, scope }) {
  const resolved = resolveCycle(now);
  const planningTerm = term ?? resolved.next?.term ?? resolved.current?.term ?? null;
  if (!planningTerm) {
    return envelope({
      data: { term: null, courses: [], totalMatches: 0, truncated: false },
      summary: 'No hay un ciclo de planificación resuelto: pasá el ciclo explícito.',
      freshness: read.freshnessFor(['catalog'], { now: now.getTime() }),
      warnings: [],
      unknown: [{ kind: 'ciclo_de_planificacion', reason: 'Ningún ciclo guardado se resolvió como actual ni próximo.' }],
      now,
    });
  }

  const pending = new Set(read.readPensum().filter((row) => row.status === 'pending').map((row) => row.code));
  // Null when the clash cannot be checked: without `schedule` no section says
  // conflictsWith, and fitsSchedule filters nothing.
  const enrolledMeetings = scope.may('schedule')
    ? read
        .readEnrollments(read.LOCAL_USER_ID, planningTerm)
        .filter((course) => course.status === 'enrolled')
        .flatMap((course) => course.sections.map((section) => ({ code: course.code, meetings: section.meetings })))
    : null;

  let courses = groupSections(catalogSections(scope, planningTerm, codes ?? null));
  if (query) {
    const needle = query.toLowerCase();
    courses = courses.filter(
      (course) => course.code.toLowerCase().includes(needle) || (course.title ?? '').toLowerCase().includes(needle)
    );
  }
  if (onlyPending) courses = courses.filter((course) => pending.has(course.code));

  const shaped = courses.map((course) => ({
    code: course.code,
    title: course.title,
    credits: course.credits,
    pendingInPensum: pending.has(course.code),
    sections: course.sections.map((section) => ({
      classNbr: section.classNbr,
      section: section.section,
      component: section.component,
      instructor: section.instructor,
      meetings: section.meetings,
      seats: section.seats,
      // El campus solo sale si la base lo tiene, y siempre con su procedencia.
      // El número de sección NO se usa para deducirlo: esa convención no está
      // publicada y una deducción presentada como dato es un dato inventado.
      campus: section.campus,
      campusSource: section.campusSource,
      campusKnown: section.campusKnown,
      ...(enrolledMeetings && {
        conflictsWith: enrolledMeetings
          .filter((enrolled) => meetingSetsOverlap(enrolled.meetings, section.meetings))
          .map((enrolled) => enrolled.code),
      }),
    })),
  }));

  const filtered = fitsSchedule && enrolledMeetings
    ? shaped
        .map((course) => ({ ...course, sections: course.sections.filter((section) => section.conflictsWith.length === 0) }))
        .filter((course) => course.sections.length > 0)
    : shaped;

  const limited = filtered.slice(0, maxResults);
  const coverage = catalogCoverage(scope, planningTerm);

  return envelope({
    data: {
      term: planningTerm,
      courses: limited,
      totalMatches: filtered.length,
      truncated: filtered.length > limited.length,
      campusNote:
        'El campus de una sección solo se conoce si el portal lo escribió; donde campusKnown es false, mikampus no lo sabe.',
      catalogNote: coverage.note,
    },
    summary: `${filtered.length} materia(s) en ${planningTerm}${term ? '' : ' (por defecto el próximo ciclo; pasá term para otro)'}${filtered.length > limited.length ? `, se devuelven ${limited.length}` : ''}.${fitsSchedule && !enrolledMeetings ? ' Sin permiso para leer el horario, no se filtró por choques.' : ''}`,
    freshness: read.freshnessFor(['catalog', 'mySchedule'], { now: now.getTime() }),
    warnings: coverage.warnings,
    unknown: [{ kind: 'prerrequisitos', reason: 'El portal no expone prerrequisitos por materia: mikampus no los conoce.' }],
    now,
  });
}

// ── 7. suggest_load ────────────────────────────────────────────────────────

function suggestLoad({ term, maxCredits, now, scope }) {
  const resolved = resolveCycle(now);
  const planningTerm = term ?? resolved.next?.term ?? resolved.current?.term ?? null;
  if (!planningTerm) {
    return envelope({
      data: null,
      summary: 'No hay un ciclo de planificación resuelto: pasá el ciclo explícito.',
      freshness: read.freshnessFor(['catalog', 'advisement'], { now: now.getTime() }),
      warnings: [],
      unknown: [{ kind: 'ciclo_de_planificacion', reason: 'Ningún ciclo guardado se resolvió como actual ni próximo.' }],
      now,
    });
  }

  const catalog = groupSections(catalogSections(scope, planningTerm)).map((course) => ({
    id: course.courseId,
    code: course.code,
    subject: course.subject,
    catalogNbr: course.catalogNbr,
    title: course.title,
    career: course.career,
    credits: course.credits,
    sections: course.sections.map((section) => ({
      id: section.sectionId,
      term: section.term,
      classNbr: section.classNbr,
      section: section.section,
      component: section.component,
      instructor: section.instructor,
      meetings: section.meetings,
      seats: section.seats
        ? { status: section.seats.status, open: section.seats.open, capacity: section.seats.cap, waitTotal: section.seats.waitTotal }
        : null,
      seatsUpdatedAt: section.seats?.capturedAt ?? null,
    })),
  }));

  const mayGrades = scope.may('tasks_grades');
  const result = recommendCourses({
    requirements: read.readRequirementTree(),
    history: mayGrades ? read.readGrades().map((row) => ({ courseCode: row.courseCode, status: row.status })) : [],
    catalog,
    maxCredits,
  });

  return envelope({
    data: { term: planningTerm, ...result },
    summary: `Propuesta para ${planningTerm}: ${result.recommendations.length} materia(s), ${result.totalCredits} crédito(s) de un máximo de ${maxCredits}.${mayGrades ? '' : ' Sin permiso para leer las notas, puede proponer una materia que ya se cursó.'}`,
    freshness: read.freshnessFor(['catalog', 'advisement', 'grades'], { now: now.getTime() }),
    warnings: catalogCoverage(scope, planningTerm).warnings,
    unknown: [{ kind: 'prerrequisitos', reason: 'La propuesta no verifica prerrequisitos: el portal no los expone.' }],
    now,
  });
}

// ── 8, 9, 10 ───────────────────────────────────────────────────────────────

// The area of each kind of blocker. Null needs none: it says nothing about the
// student. A kind missing here is left out.
const BLOCKER_AREAS = {
  hold: 'curriculum_enrollment',
  enrollment_window_closing: 'curriculum_enrollment',
  enrollment_window_closed: 'curriculum_enrollment',
  cart_has_closed_sections: 'curriculum_enrollment',
  monitoring_gap: 'curriculum_enrollment',
  nothing_enrolled: 'schedule',
  agent_down: null,
  data_integrity: null,
};

const HOLD_WITHOUT_TEXT = {
  title: 'Tienes un hold en MiCampus',
  detail: 'Este agente no tiene permiso para leer su texto, porque puede hablar de dinero. Está en MiCampus y en mikampus.',
};

function visibleBlocker(scope, blocker) {
  // The kind of these two is the source they talk about, first word of the title.
  if (blocker.kind === 'stale_data' || blocker.kind === 'never_synced') {
    return mayReadSync(scope, blocker.title.split(' ')[0]) ? blocker : null;
  }
  const area = own(BLOCKER_AREAS, blocker.kind);
  if (area === undefined || (area && !scope.may(area))) return null;
  return blocker.kind === 'hold' && !scope.may('payments') ? { ...blocker, ...HOLD_WITHOUT_TEXT } : blocker;
}

function blockers({ now, scope }) {
  const found = getBlockers({ now });
  const list = found.map((blocker) => visibleBlocker(scope, blocker)).filter(Boolean);
  const nothing = found.length
    ? 'De lo que este agente puede leer, nada te está frenando. Hay algo más que no tiene permiso para leer.'
    : 'Nada te está frenando según los datos locales.';
  return envelope({
    data: { blockers: list },
    summary: list.length === 0 ? nothing : `${list.length} cosa(s) te están frenando. La más urgente: ${list[0].title}.`,
    freshness: read.freshnessFor(ALL_DATASETS, { now: now.getTime() }),
    warnings: [],
    unknown: [],
    now,
  });
}

const UPCOMING_AREAS = {
  class: 'schedule',
  term_start: 'schedule',
  term_end: 'schedule',
  enrollment_window_open: 'curriculum_enrollment',
  enrollment_window_close: 'curriculum_enrollment',
  scheduled_enroll: 'curriculum_enrollment',
  watcher_appointment: 'curriculum_enrollment',
  assign_due: 'tasks_grades',
  forum_due: 'tasks_grades',
};

// src/mcp/kino.js builds the whole list for Kino; an agent gets its part. The
// revision covers only the items that go out, with the same formula: the one of
// the whole list would tell that something the agent may not read has changed.
function visibleUpcoming(scope, data) {
  const granted = new Set([...new Set(Object.values(UPCOMING_AREAS))].filter((area) => scope.may(area)));
  const items = data.items.filter((item) => granted.has(own(UPCOMING_AREAS, item.kind)));
  if (items.length === data.items.length) return data;
  const revision = crypto
    .createHash('sha256')
    .update(items.map((item) => `${item.id}|${item.startsAt}|${item.endsAt ?? ''}`).join('\n'))
    .digest('hex')
    .slice(0, 12);
  return { ...data, revision, items };
}

function upcoming({ horizonDays, now, scope }) {
  const data = visibleUpcoming(scope, getUpcoming({ horizonDays, now }));
  return envelope({
    data,
    summary: `${data.items.length} evento(s) en los próximos ${horizonDays} días (revisión ${data.revision}).`,
    freshness: read.freshnessFor(['mySchedule', 'enrollmentWindows'], { now: now.getTime() }),
    warnings: read.termIntegrityWarnings(),
    // Esta lista no trae las fechas del calendario académico (retiro,
    // modificación, notas): su contrato con Kino es de clases, ventanas y
    // entregas. Se dice cuáles existen y dónde están, en vez de afirmar que
    // nadie las publicó.
    unknown: calendarStagesNote(now),
    now,
  });
}

function calendarStagesNote(now) {
  const resolved = resolveCycle(now);
  const target = resolved.current ?? resolved.next;
  const known = target
    ? new Set(eventsForTerm(target.term, { startDate: target.startDate, endDate: target.endDate }).map((event) => event.event))
    : new Set();
  return ['modificacion-inscripcion', 'retiro-parcial', 'retiro-total', 'notas'].map((kind) => ({
    kind,
    reason: known.has(kind)
      ? `${TERM_EVENT_LABELS[kind]} del ciclo ${target.term} tiene fecha en el calendario académico, pero esta lista no la incluye: pedila con get_cycle.`
      : `${TERM_EVENT_LABELS[kind]} no tiene fecha conocida para ${target ? `el ciclo ${target.term}` : 'ningún ciclo'}. ${PORTAL_SILENT_ON}`,
  }));
}

// The newest `limit` rows the connection may read. The window grows until it has
// them, because one kind can fill the newest rows by itself.
function visibleRows(readNewest, limit, isVisible) {
  for (let window = limit; ; window *= 4) {
    const rows = readNewest(window);
    const visible = rows.filter(isVisible);
    if (visible.length >= limit || rows.length < window) return { visible: visible.slice(0, limit), any: rows.length > 0 };
  }
}

function activity({ limit, now, scope }) {
  // A row whose kind has no area is left out: nobody can say what it talks about.
  const { visible: actions, any: anyAction } = visibleRows(
    (window) => read.readActionLog(read.LOCAL_USER_ID, window),
    limit,
    (row) => {
      const area = areaOfLoggedAction(row.action);
      return area !== null && scope.may(area);
    }
  );
  const { visible: syncs } = visibleRows(
    (window) => read.readSyncLog(read.LOCAL_USER_ID, window),
    limit,
    (row) => mayReadSync(scope, row.kind)
  );
  const merged = [
    ...actions.map((row) => ({
      at: row.createdAt,
      type: 'action',
      what: row.action,
      detail: row.detail,
      result: row.portalResponse,
      ok: row.ok === null ? null : row.ok === 1,
    })),
    ...syncs.map((row) => ({
      at: row.finishedAt,
      type: 'sync',
      what: row.kind,
      detail: row.term,
      result: row.detail ?? `${row.rows ?? 0} fila(s)`,
      ok: row.status === 'ok',
    })),
  ]
    .filter((entry) => entry.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);

  return envelope({
    data: { entries: merged, connection: connectionMode() },
    summary: `${merged.length} evento(s) recientes de mikampus.`,
    freshness: [],
    warnings: [],
    unknown: !anyAction ? [{ kind: 'acciones', reason: 'mikampus nunca ejecutó una acción sobre tu matrícula.' }] : [],
    now,
  });
}

// ── Registro ───────────────────────────────────────────────────────────────
// Cada herramienta declara su propósito en la descripción porque eso es lo que
// el modelo lee para decidir cuándo llamarla; una descripción vaga produce seis
// llamadas y una respuesta mala.

// ── La PVA (Moodle): el aula ───────────────────────────────────────────────
//
// Contestan preguntas que MiCampus no puede contestar, y la confusión que hay
// que evitar activamente es la de las notas: el libro de la PVA es lo que el
// profesor puso en su aula, y el expediente de MiCampus es lo oficial. No son
// la misma nota, así que cada herramienta de acá lo dice en su descripción y el
// glosario lo repite.

const PVA_NOT_A_TRANSCRIPT =
  'La nota de la PVA es la del aula, la que el profesor puso en su libro. La oficial del expediente sale de MiCampus (get_academics) y no tiene por qué coincidir.';

const PVA_FEED_ONLY_PENDING =
  'El calendario de la PVA solo publica lo que tiene acción pendiente: una entrega ya hecha desaparece de ese feed. Lo que se sabe de una tarea entregada sale de la tarea, no del calendario.';

const PVA_NO_ANNOUNCEMENT_BODY =
  'El texto de ese anuncio todavía no se leyó: el sync de foros baja los mensajes de los foros de anuncios, y este todavía no pasó por ahí (o el aula está oculta en el tablero y no se sincroniza). De ese anuncio se sabe que existe y en qué materia; preview trae el resumen corto que manda la PVA, que no es el texto completo.';

// Por qué un material bajado no tiene texto buscable. Sale en la respuesta para
// que cero resultados no se confunda con "no lo tenés".
const EXTRACTOR_REASONS = {
  imagen: 'Es una imagen: haría falta OCR.',
  doc: 'Es un .doc binario viejo, que necesita otra herramienta para leerse.',
  pdf: 'El PDF no trae capa de texto: es un escaneo.',
  desconocido: 'No hay extractor para ese tipo de archivo.',
};

function extractorReason(extractor) {
  return EXTRACTOR_REASONS[extractor] ?? 'Ese archivo no dejó texto que indexar.';
}

function pvaSearch({ query, limit, now }) {
  const hits = read.pvaSearchFiles(read.LOCAL_USER_ID, query, { limit });
  const corpus = read.pvaCorpus();
  const warnings = [];
  const unknown = [];

  const sinBajar = corpus.files - corpus.downloaded;
  if (sinBajar > 0) {
    unknown.push({
      kind: 'pva_materiales_sin_bajar',
      reason: `${sinBajar} de ${corpus.files} material(es) no se han descargado: su contenido no entra en esta búsqueda.`,
    });
  }
  const sinTexto = corpus.downloaded - corpus.indexed;
  if (sinTexto > 0) {
    warnings.push({
      kind: 'pva_materiales_sin_texto',
      detail: `${sinTexto} material(es) bajados no dejaron texto (imágenes, PDF escaneados o formatos sin extractor). Están, pero no se pueden buscar por dentro.`,
    });
  }
  if (!corpus.indexed) {
    unknown.push({
      kind: 'pva_indice_vacio',
      reason: 'No hay ningún material indexado todavía: una búsqueda sin resultados acá no significa que el tema no esté en tus materiales.',
    });
  }

  return envelope({
    data: {
      query: String(query),
      hits: hits.map((hit) => ({
        fileId: hit.fileId,
        filename: hit.filename,
        courseId: hit.courseId,
        courseShortname: hit.courseShortname ?? null,
        cmid: hit.cmid,
        moduleName: hit.moduleName ?? null,
        extractor: hit.extractor,
        pages: hit.pages ?? null,
        snippet: hit.snippet ?? '',
      })),
      corpus,
    },
    summary: hits.length
      ? `${hits.length} material(es) mencionan eso, de ${corpus.indexed} indexado(s).`
      : `Ningún material indexado menciona eso (hay ${corpus.indexed} de ${corpus.files} con texto buscable).`,
    freshness: read.freshnessFor(['pvaFiles', 'pvaContents'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

// Cuánto texto sale por llamada. 20 000 caracteres son unas diez páginas: una
// lectura de clase entera entra de una, y un libro completo se pide por partes
// en vez de llenar la ventana de contexto de golpe.
const PVA_FILE_CHUNK = 20_000;

// A partir de cuántas partes un material deja de ser una lectura de clase y pasa
// a ser un libro de texto o un dataset. Recorrerlo entero son decenas de
// llamadas y casi nunca es lo que se quiso preguntar, así que la respuesta dice
// cuántas harían falta y cuál es el camino corto. Se cuenta en partes y no en
// caracteres porque el tamaño de cada parte lo elige quien llama.
const PVA_FILE_MANY_PARTS = 10;


function pvaFile({ fileId, query, course, offset, maxChars, now }) {
  const courseId = course ? resolvePvaCourse(course).courseId : null;
  const limit = maxChars ?? PVA_FILE_CHUNK;
  const warnings = [];
  const unknown = [];

  let target = null;
  let matches = [];
  if (fileId != null) {
    target = read.pvaFile(read.LOCAL_USER_ID, fileId);
  } else if (query) {
    const found = read.pvaFindFiles(read.LOCAL_USER_ID, { query, courseId });
    // Con varios candidatos se devuelven las opciones y no se elige: adivinar
    // cuál de tres PDF quiso decir es exactamente donde un agente inventa.
    if (found.length === 1) target = read.pvaFile(read.LOCAL_USER_ID, found[0].fileId);
    else {
      matches = found.map((entry) => ({
        fileId: entry.fileId,
        filename: entry.filename,
        courseShortname: entry.courseShortname ?? null,
      }));
    }
  } else {
    throw new Error('Hace falta el fileId del material o parte de su nombre.');
  }

  const freshness = read.freshnessFor(['pvaFiles', 'pvaContents'], { now: now.getTime() });

  if (!target) {
    return envelope({
      data: { file: null, text: '', offset: 0, nextOffset: null, matches },
      summary: matches.length
        ? `Hay ${matches.length} materiales que coinciden: hace falta elegir uno por su fileId.`
        : 'No encontré ese material en lo que se leyó del aula.',
      freshness,
      warnings,
      unknown,
      now,
    });
  }

  const content = target.content ?? '';
  const chars = content.length;
  const from = Math.min(Math.max(0, offset ?? 0), chars);
  const text = content.slice(from, from + limit);
  const nextOffset = from + text.length < chars ? from + text.length : null;

  if (target.extractor == null) {
    unknown.push({
      kind: 'pva_material_sin_bajar',
      reason: 'La PVA declara este material pero todavía no se descargó: no hay contenido que leer, y que esté vacío acá no dice nada de lo que tiene adentro.',
    });
  } else if (!chars) {
    unknown.push({ kind: 'pva_material_sin_texto', reason: extractorReason(target.extractor) });
  }
  if (nextOffset != null) {
    warnings.push({
      kind: 'pva_material_truncado',
      detail: `Van ${text.length} de ${chars} caracteres. El resto se pide con offset=${nextOffset}.`,
    });
  }
  const partes = Math.ceil(chars / limit);
  if (partes > PVA_FILE_MANY_PARTS) {
    warnings.push({
      kind: 'pva_material_enorme',
      detail: `Este material son ${chars} caracteres${target.pages ? ` en ${target.pages} páginas` : ''}: leerlo entero son ${partes} llamadas. Para una pregunta concreta, search_pva_files encuentra el pasaje sin recorrerlo.`,
    });
  }
  // La redacción borra lo que tenga forma de matrícula, y en el texto de un
  // material eso alcanza a un rango de años o de páginas. Se avisa con el mismo
  // patrón que redacta, no con una copia: avisar de un agujero que no existe es
  // tan malo como no avisar del que sí.
  if (MATRICULA.test(text)) {
    warnings.push({
      kind: 'pva_texto_redactado',
      detail: 'Este fragmento trae secuencias con forma de matrícula (####-####). La redacción las reemplaza antes de salir, así que un rango de años o de páginas va a aparecer como [matrícula-redactada].',
    });
  }

  return envelope({
    data: {
      file: {
        fileId: target.fileId,
        filename: target.filename,
        courseId: target.courseId,
        courseShortname: target.courseShortname ?? null,
        cmid: target.cmid,
        moduleName: target.moduleName ?? null,
        mimetype: target.mimetype ?? null,
        extractor: target.extractor ?? null,
        pages: target.pages ?? null,
        chars,
      },
      text,
      offset: from,
      nextOffset,
      matches: [],
    },
    summary: chars
      ? `${target.filename}${target.courseShortname ? ` (${target.courseShortname})` : ''}: ${text.length} de ${chars} caracteres.`
      : `${target.filename}: no hay texto que leer todavía.`,
    freshness,
    warnings,
    unknown,
    now,
  });
}

// Una materia se nombra como la nombra el estudiante (MAT-101-01) o por su id.
function resolvePvaCourse(ref) {
  const course = read.pvaResolveCourse(read.LOCAL_USER_ID, ref);
  if (!course) throw new Error(`No encontré esa materia en la PVA: ${ref}`);
  return course;
}

function pvaCourses({ term, now, scope: permissions }) {
  const scope = resolvePvaScope(term, now);
  const index = courseIndex();
  const all = [...index.values()];
  // Un aula cuyo nombre no dice el ciclo entra siempre: suponerle un ciclo la
  // escondería justo cuando se está cursando (shared/pva.ts, pvaTermCode).
  const selected = all.filter((course) => inScope(scope, index, course.courseId));
  // Lo que queda afuera se resume por ciclo, para que "no está" nunca se lea
  // como "no existe": está en otro ciclo y se pide con term.
  const otherCycles = new Map();
  for (const course of all.filter((entry) => !selected.includes(entry))) {
    const key = course.term ?? 'sin_ciclo';
    otherCycles.set(key, (otherCycles.get(key) ?? 0) + 1);
  }
  const courses = selected.map((course) => ({
    ...course,
    teachers: teachersFor(course, permissions),
    contact: { email: null, emailKnown: false },
  }));
  const warnings = [];
  const unknown = [];

  const ocultas = courses.filter((course) => course.hiddenInDashboard);
  if (ocultas.length) {
    warnings.push({
      kind: 'pva_aula_oculta',
      detail: `${ocultas.length} aula(s) están ocultas en tu tablero de la PVA (${ocultas.map((course) => course.shortname).join(', ')}). Se listan igual porque siguen siendo tuyas, pero el sync no refresca su contenido, tareas ni foros: lo que se ve de ellas es de antes de ocultarlas.`,
    });
  }
  unknown.push({
    kind: 'pva_correo_del_profesor',
    reason:
      'El correo del profesor no se conoce: la PVA no deja a un estudiante listar participantes (core_enrol_get_enrolled_users está fuera de su alcance) y MiCampus solo publica el nombre. teachers trae el nombre con su procedencia; el correo no se deduce del nombre.',
  });

  const sinLibro = courses.filter((course) => course.gradebook.reachable === false);
  for (const course of sinLibro) {
    unknown.push({
      kind: `pva_gradebook:${course.shortname}`,
      reason: `El profesor tiene el libro oculto en esa materia (${course.gradebook.errorcode ?? 'sin permiso'}). La nota puede existir igual: se ve tarea por tarea con get_pva_assignment.`,
    });
  }
  const sinContenido = courses.filter((course) => course.contentsSyncedAt == null);
  if (sinContenido.length) {
    unknown.push({
      kind: 'pva_contents',
      reason: `Todavía no se bajó el contenido de ${sinContenido.length} materia(s): sus secciones y materiales no se pueden citar.`,
    });
  }
  const inaccesibles = read.pvaInaccessible();
  if (inaccesibles.length) {
    warnings.push({
      kind: 'pva_modulos_sin_acceso',
      detail: `La PVA reporta ${inaccesibles.length} módulo(s) que existen y este usuario no puede ver. No aparecen en el contenido ni en las tareas.`,
    });
  }

  const others = [...otherCycles.entries()].map(([cycleTerm, count]) => ({ term: cycleTerm, courses: count }));
  return envelope({
    data: { term: scope.term, scope: scope.label, courses, otherCycles: others },
    summary: courses.length
      ? `${courses.length} aula(s) del ${scope.label}. ${courses.reduce((total, course) => total + course.assignments.openNow, 0)} tarea(s) abiertas ahora.${
          others.length ? ` Hay más aulas en otros ciclos (${others.map((entry) => `${entry.term}: ${entry.courses}`).join(', ')}); pedilas con term.` : ''
        }`
      : `No hay aulas del ${scope.label} en la PVA (o todavía no se sincronizó el aula).`,
    freshness: read.freshnessFor(['pvaCourses', 'pvaAssignments', 'pvaGrades'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

// Quién da la materia, con de dónde salió el nombre. Dos fuentes y ninguna
// completa: MiCampus publica el profesor de la sección (si el catálogo la
// tiene), y el foro de anuncios dice quién escribió en él, que en la práctica
// es el profesor del aula.
function teachersFor(course, permissions) {
  const names = new Map();
  if (course.micampus && course.term && permissions.may('schedule')) {
    const enrolled = read
      .readEnrollments(read.LOCAL_USER_ID, course.term)
      .find((entry) => entry.code === course.micampus.code);
    for (const section of enrolled?.sections ?? []) {
      const name = knownInstructor(section.instructor);
      if (name && section.classNbr === course.classNbr) names.set(name, 'micampus');
    }
  }
  for (const post of read.pvaAnnouncementPosts(read.LOCAL_USER_ID, { limit: 200 })) {
    if (post.courseId === course.courseId && post.author && !post.isMine && !names.has(post.author)) {
      names.set(post.author, 'pva_anuncios');
    }
  }
  return [...names.entries()].map(([name, source]) => ({ name, source }));
}

function pvaDue({ days, term, now }) {
  const scope = resolvePvaScope(term ?? 'all', now);
  const index = courseIndex();
  const items = read
    .pvaDue(read.LOCAL_USER_ID, { now: now.getTime(), days })
    .filter((item) => inScope(scope, index, item.courseId))
    .map((item) => ({ ...item, dueLocal: localStamp(item.dueAt), term: index.get(item.courseId)?.term ?? null }));
  const warnings = [];
  const unknown = [{ kind: 'pva_calendario', reason: PVA_FEED_ONLY_PENDING }];

  const ausentes = read.pvaMissingEvents(read.LOCAL_USER_ID, { from: Math.floor(now.getTime() / 1000) });
  if (ausentes.upcoming) {
    warnings.push({
      kind: 'pva_eventos_ausentes',
      detail: `${ausentes.upcoming} fecha(s) FUTURAS dejaron de venir en el feed. Puede ser que se entregaron antes de tiempo, o que el profesor las borró o las movió: no se descartan solas.`,
    });
  }
  // Las que ya vencieron y salieron del feed son lo normal: el feed solo
  // publica lo que tiene acción pendiente. Se cuentan sin alarma.
  if (ausentes.past) {
    unknown.push({
      kind: 'pva_eventos_pasados_fuera_del_feed',
      reason: `${ausentes.past} fecha(s) ya vencidas salieron del feed, que es lo normal al entregar o al cerrar el ciclo. Su estado real se ve tarea por tarea con get_pva_assignment o en get_pending.`,
    });
  }
  const quizzesSinSeguimiento = items.filter((item) => item.kind === 'quiz' && item.submitted == null);
  if (quizzesSinSeguimiento.length) {
    unknown.push({
      kind: 'pva_intento_de_cuestionario',
      reason: `${quizzesSinSeguimiento.length} cuestionario(s) sin seguimiento de finalización: la PVA no le dice a mikampus si ya hiciste el intento.`,
    });
  }
  const sinEstado = items.filter((item) => item.assignmentId != null && item.status == null);
  if (sinEstado.length) {
    unknown.push({
      kind: 'pva_estado_de_entrega',
      reason: `De ${sinEstado.length} tarea(s) no se consultó el estado de entrega todavía: no se sabe si están entregadas.`,
    });
  }

  const pendientes = items.filter((item) => item.submitted !== true);
  return envelope({
    data: { horizonDays: days, term: scope.term, items },
    summary: items.length
      ? `${items.length} fecha(s) en ${days} día(s) (${scope.label}), ${pendientes.length} sin entregar.`
      : `Nada vence en los próximos ${days} día(s) (${scope.label}), según lo último que se leyó del aula. Lo vencido sin entregar no sale acá: está en get_pending.`,
    freshness: read.freshnessFor(['pvaCalendar', 'pvaAssignments', 'pvaSubmissions'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

function pvaAssignment({ assignmentId, cmid, query, now }) {
  const found = read.pvaAssignment(read.LOCAL_USER_ID, { assignmentId, cmid, query });
  const unknown = [];
  const warnings = [];

  if (!found.assignment) {
    return envelope({
      data: { assignment: null, matches: found.matches },
      summary: found.matches.length
        ? `Hay ${found.matches.length} tareas que coinciden: hace falta elegir una.`
        : 'No encontré esa tarea en lo que se leyó del aula.',
      freshness: read.freshnessFor(['pvaAssignments', 'pvaSubmissions'], { now: now.getTime() }),
      warnings,
      unknown,
      now,
    });
  }

  const row = found.assignment;
  const seconds = Math.floor(now.getTime() / 1000);
  const state = row.status
    ? submissionState({
        duedate: row.duedate ?? null,
        cutoffdate: row.cutoffdate ?? null,
        extensionAt: row.extensionAt ?? null,
        submissionDrafts: row.submissionDrafts ?? 0,
        status: row.status,
        submittedAt: row.submittedAt ?? null,
        canEdit: row.canEdit === 1,
        gradingStatus: row.gradingStatus ?? null,
        nowSeconds: seconds,
      })
    : null;

  if (!state) {
    unknown.push({
      kind: 'pva_estado_de_entrega',
      reason: 'No se consultó el estado de esta tarea: no se sabe si está entregada ni si todavía se puede editar.',
    });
  }
  if (row.cutoffdate == null && row.duedate != null) {
    warnings.push({
      kind: 'pva_sin_corte',
      detail: 'Esta tarea no tiene fecha de corte: la PVA acepta entregas tarde indefinidamente, aunque la fecha de entrega ya pasó.',
    });
  }
  if (row.gradingStatus === 'graded') unknown.push({ kind: 'pva_nota', reason: PVA_NOT_A_TRANSCRIPT });

  const assignment = {
    assignmentId: row.assignmentId,
    cmid: row.cmid,
    courseId: row.courseId,
    courseShortname: row.courseShortname ?? null,
    name: row.name,
    intro: row.intro || null,
    opensAt: read.pvaIso(row.opensAt),
    dueAt: read.pvaIso(row.duedate),
    cutoffAt: read.pvaIso(row.cutoffdate),
    extensionAt: read.pvaIso(row.extensionAt),
    gradeMax: row.gradeMax ?? 0,
    submission: state
      ? {
          status: row.status,
          attempt: row.attempt ?? 0,
          submittedAt: read.pvaIso(row.submittedAt),
          gradingStatus: row.gradingStatus ?? 'notgraded',
          canEdit: state.canEdit,
          isLate: state.isLate,
          isOverdue: state.isOverdue,
          acceptsLate: state.acceptsLate,
          closedForever: state.closedForever,
        }
      : null,
    grade:
      row.gradeRaw == null && row.gradeDisplay == null
        ? null
        : {
            value: row.gradeValue ?? null,
            raw: row.gradeRaw ?? null,
            display: row.gradeDisplay ?? null,
            gradedAt: read.pvaIso(row.gradedAt),
            comment: row.comment || null,
          },
  };

  const estado = state?.submitted ? (state.graded ? 'entregada y calificada' : 'entregada, sin calificar') : 'sin entregar';
  return envelope({
    data: { assignment, matches: found.matches },
    summary: `${assignment.name}: ${estado}${assignment.dueAt ? `, vence ${assignment.dueAt}` : ', sin fecha límite'}.`,
    freshness: read.freshnessFor(['pvaAssignments', 'pvaSubmissions'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

function pvaGrades({ course, now }) {
  const target = resolvePvaCourse(course);
  const { items, total, access } = read.pvaGradeItems(read.LOCAL_USER_ID, target.courseId);
  const unknown = [{ kind: 'pva_nota', reason: PVA_NOT_A_TRANSCRIPT }];
  const warnings = [];

  const reachable = access?.reachable !== 0;
  if (!reachable) {
    unknown.push({
      kind: 'pva_libro_oculto',
      reason: `El profesor tiene el libro oculto en esta materia (${access?.errorcode ?? 'sin permiso'}). Lo que hay guardado es de antes de que lo ocultara; una nota nueva puede existir y verse tarea por tarea.`,
    });
  }
  if (access?.showGrades === 0) {
    warnings.push({
      kind: 'pva_sin_libro',
      detail: 'Esta materia tiene el libro deshabilitado en la PVA: no hay total ni items que leer.',
    });
  }
  const provisionales = items.filter((item) => item.isGradable === 1 && item.raw == null && /\d/.test(item.range ?? ''));
  if (provisionales.length) {
    warnings.push({
      kind: 'pva_sin_calificar',
      detail: `${provisionales.length} item(s) califican y todavía no tienen nota.`,
    });
  }

  return envelope({
    data: {
      courseId: target.courseId,
      courseShortname: target.shortname ?? null,
      total,
      reachable,
      items: items.map((item) => ({
        itemId: item.itemId,
        name: item.name ?? null,
        itemtype: item.itemtype,
        cmid: item.cmid ?? null,
        // Un item que no califica no está "pendiente": no va a tener nota nunca.
        isGradable: item.isGradable === 1,
        raw: item.raw ?? null,
        display: item.display ?? '',
        range: item.range ?? '',
        percentage: item.percentage ?? '',
        gradedAt: read.pvaIso(item.gradedAt),
        hidden: item.isHidden === 1,
        feedback: item.feedback || null,
      })),
    },
    summary: reachable
      ? `${target.shortname}: total ${total ?? 'sin publicar'}, ${items.length} item(s) en el libro del aula.`
      : `${target.shortname}: el libro del aula no es legible ahora. Lo que se muestra es lo último que se pudo leer.`,
    freshness: read.freshnessFor(['pvaGrades'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

function pvaForum({ forumId, cmid, query, now }) {
  const found = read.pvaForum(read.LOCAL_USER_ID, { forumId, cmid, query });
  const freshness = read.freshnessFor(['pvaForums'], { now: now.getTime() });
  const unknown = [];
  if (!found.forum) {
    return envelope({
      data: { forum: null, matches: found.matches, discussions: [] },
      summary: found.matches.length
        ? `Hay ${found.matches.length} foros que coinciden: hace falta elegir uno.`
        : 'No encontré ese foro en lo que se leyó del aula.',
      freshness,
      unknown,
      now,
    });
  }
  const f = found.forum;
  if (!found.postsSynced || (f.type !== 'news' && !found.discussions.length && f.numDiscussions > 0)) {
    unknown.push({
      kind: 'pva_mensajes_de_foro',
      reason: 'Los mensajes de este foro todavía no se leyeron: el foro tiene discusiones pero aquí no hay ninguna. Un borrador escrito ahora no sabe qué dijeron los compañeros.',
    });
  }
  const discussions = found.discussions.map((d) => ({
    discussionId: d.discussionId,
    subject: d.posts[0]?.subject ?? null,
    posts: d.posts.map((p) => ({
      postId: p.postId,
      parentId: p.parentId ?? null,
      subject: p.subject ?? null,
      author: p.author ?? null,
      isMine: p.isMine === 1,
      createdAt: read.pvaIso(p.createdAt),
      text: p.text ?? '',
    })),
  }));
  const posts = discussions.reduce((n, d) => n + d.posts.length, 0);
  const mine = discussions.some((d) => d.posts.some((p) => p.isMine));
  return envelope({
    data: {
      forum: {
        forumId: f.forumId,
        cmid: f.cmid,
        name: f.name,
        courseShortname: f.courseShortname ?? null,
        type: f.type,
        intro: htmlToText(f.intro ?? ''),
        dueAt: f.duedate ? read.pvaIso(f.duedate) : null,
        answeredByMe: mine,
      },
      matches: [],
      discussions,
    },
    summary: `${f.name}: ${discussions.length} discusión(es), ${posts} mensaje(s)${mine ? ', ya publicaste aquí' : ''}.`,
    freshness,
    unknown,
    now,
  });
}

// El mensaje al que apunta un aviso de foro: discuss.php?d=<discusión>#p<mensaje>.
function postIdOf(url) {
  const match = /discuss\.php\?d=\d+(?:[^#]*)#p(\d+)/.exec(String(url ?? ''));
  return match ? Number(match[1]) : null;
}

// Los avisos de foro de un aula que no se sincroniza llegan sin course_id, pero
// su asunto empieza con el nombre corto del aula ("CSTI-1930-5225: ...").
function shortnameInSubject(subject) {
  const match = /^([A-Z]{2,}-\d{3,6}-\d{3,6}):/.exec(String(subject ?? ''));
  return match ? match[1] : null;
}

function noticeKind(notification, post) {
  const forumType = notification.forumType ?? post?.forumType ?? null;
  if (notification.component === 'mod_forum') {
    // Solo es anuncio del profesor si el foro es de tipo news: el resto de los
    // foros llega por el mismo component y no debe presentarse como anuncio.
    if (forumType === 'news') return 'anuncio';
    return 'mensaje_de_foro';
  }
  if (notification.eventtype === 'assign_due_soon') return 'tarea_por_vencer';
  if (notification.component === 'mod_assign') return 'tarea';
  return 'otro';
}

function pvaAnnouncements({ limit, term, now }) {
  const scope = resolvePvaScope(term ?? 'all', now);
  const index = courseIndex();
  const notifications = read.pvaNotifications(read.LOCAL_USER_ID, { limit });
  const posts = read.pvaPostsById(
    read.LOCAL_USER_ID,
    notifications.map((notification) => postIdOf(notification.url)).filter((id) => id != null)
  );
  const foros = read.pvaAnnouncementForums();
  const coverage = read.pvaAnnouncementCoverage();
  const unknown = [];
  const warnings = [];

  const items = notifications
    .map((notification) => {
      const post = posts.get(postIdOf(notification.url)) ?? null;
      const byName = notification.courseId == null ? read.pvaCourseByShortname(read.LOCAL_USER_ID, shortnameInSubject(notification.subject)) : null;
      const courseId = notification.courseId ?? post?.courseId ?? byName?.courseId ?? null;
      return {
        kind: noticeKind(notification, post),
        notificationId: notification.notificationId,
        courseId,
        courseShortname: notification.courseShortname ?? index.get(courseId)?.shortname ?? byName?.shortname ?? null,
        term: index.get(courseId)?.term ?? null,
        subject: notification.subject,
        contextName: notification.contextName ?? null,
        url: notification.url ?? null,
        createdAt: read.pvaIso(notification.createdAt),
        createdLocal: localStamp(read.pvaIso(notification.createdAt)),
        // El cuerpo completo, cuando el mensaje del foro ya se leyó. preview es
        // el resumen de una línea que manda la PVA en el aviso.
        author: post?.author ?? null,
        body: post?.text ?? null,
        preview: notification.smallMessage ?? null,
        // Lo mueve el portal web también: sirve para mostrar, no para decidir si
        // ya se le avisó a alguien.
        readInPortal: notification.readRemote === 1,
      };
    })
    .filter((item) => inScope(scope, index, item.courseId));

  // Los anuncios del profesor publicados en el tablón, con su texto. No
  // dependen de la campanita: un anuncio puede no haber generado aviso.
  const teacherAnnouncements = read
    .pvaAnnouncementPosts(read.LOCAL_USER_ID, { limit })
    .filter((post) => !post.isMine && inScope(scope, index, post.courseId))
    .map((post) => ({
      postId: post.postId,
      discussionId: post.discussionId,
      courseId: post.courseId,
      courseShortname: post.courseShortname ?? null,
      term: index.get(post.courseId)?.term ?? null,
      subject: post.subject ?? null,
      author: post.author ?? null,
      createdAt: read.pvaIso(post.createdAt),
      createdLocal: localStamp(read.pvaIso(post.createdAt)),
      text: post.text ?? '',
    }));

  const sinCurso = items.filter((item) => item.courseId == null);
  if (sinCurso.length) {
    warnings.push({
      kind: 'pva_aviso_sin_curso',
      detail: `${sinCurso.length} aviso(s) apuntan a una actividad de un aula que mikampus no tiene guardada: se muestran igual, con su título.`,
    });
  }
  const anunciosSinCuerpo = items.filter((item) => item.kind === 'anuncio' && item.body == null);
  if (anunciosSinCuerpo.length || coverage.withDiscussions > coverage.withPosts) {
    unknown.push({ kind: 'pva_anuncios', reason: PVA_NO_ANNOUNCEMENT_BODY });
  }
  if (!foros.length) {
    unknown.push({
      kind: 'pva_foro_de_anuncios',
      reason: 'Ninguna materia sincronizada tiene foro de anuncios. El tablón del profesor es opcional y muchas materias no lo usan.',
    });
  }

  return envelope({
    data: { term: scope.term, items, teacherAnnouncements, unreadInPortal: null },
    summary: items.length || teacherAnnouncements.length
      ? `${items.length} aviso(s) recientes del aula (${scope.label}), ${items.filter((item) => item.kind === 'anuncio').length} del profesor; ${teacherAnnouncements.length} anuncio(s) del tablón con su texto.`
      : `No hay avisos recientes en el aula (${scope.label}).`,
    freshness: read.freshnessFor(['pvaNotifications', 'pvaForums'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

const PENDING_STATUS_NOTE =
  'status: pendiente, vencida_acepta_tarde (venció y la PVA todavía recibe), cerrada_sin_entregar, entregada, entregada_calificada, sin_acceso (la PVA no deja ver la actividad), desconocido (nunca se consultó). Foros: pendiente, respondido_por_mi, vencido_sin_responder, cerrado_sin_responder, desconocido (sus mensajes nunca se leyeron). Cuestionarios: por_abrir, abierto_sin_hacer, hecho, cerrado_sin_hacer; abierto y cerrado a secas cuando el profesor no activó la finalización y no se sabe si hiciste el intento.';

function pending({ days, overdueDays, term, includeDone, now }) {
  const result = pendingWork({ days, overdueDays, term, includeDone, now });
  const warnings = [];
  const unknown = [];
  if (result.counts.unknownStatus) {
    unknown.push({
      kind: 'pva_estado_desconocido',
      reason: `${result.counts.unknownStatus} actividad(es) con status desconocido: su estado de entrega o sus mensajes nunca se leyeron. No se asume que estén pendientes ni hechas.`,
    });
  }
  if (result.counts.noAccess) {
    warnings.push({
      kind: 'pva_sin_acceso',
      detail: `${result.counts.noAccess} actividad(es) existen pero la PVA responde que no tenés acceso (suele ser una restricción del profesor). El sync ya no las consulta.`,
    });
  }
  if (result.counts.quizzesWithoutTracking) {
    unknown.push({
      kind: 'pva_intento_de_cuestionario',
      reason: `${result.counts.quizzesWithoutTracking} cuestionario(s) sin seguimiento de finalización: la PVA no le dice a mikampus si ya hiciste el intento.`,
    });
  }
  if (result.hiddenCourses.length) {
    warnings.push({
      kind: 'pva_aula_oculta',
      detail: `${result.hiddenCourses.length} aula(s) de este alcance están ocultas en tu tablero de la PVA (${result.hiddenCourses.map((course) => course.shortname).join(', ')}): el sync no las refresca, así que una tarea nueva ahí no aparece.`,
    });
  }
  const atrasadas = result.items.filter((item) => /vencid|cerrad/.test(item.status));
  return envelope({
    data: {
      term: result.scope.term,
      scope: result.scope.label,
      window: result.window,
      statusLegend: PENDING_STATUS_NOTE,
      items: result.items,
      doneHidden: result.hiddenDone,
    },
    summary: result.items.length
      ? `${result.items.length} actividad(es) del ${result.scope.label} entre ${result.window.from.slice(0, 10)} y ${result.window.to.slice(0, 10)}${
          atrasadas.length ? `, ${atrasadas.length} ya vencida(s) sin hacer` : ''
        }${result.hiddenDone ? `; ${result.hiddenDone} ya hecha(s) no se listan (includeDone las muestra)` : ''}. Horas en ${PVA_TIMEZONE} en dueLocal.`
      : `Nada pendiente en el aula del ${result.scope.label} entre ${result.window.from.slice(0, 10)} y ${result.window.to.slice(0, 10)}${result.hiddenDone ? ` (${result.hiddenDone} ya hecha(s))` : ''}.`,
    freshness: read.freshnessFor(['pvaAssignments', 'pvaSubmissions', 'pvaForums', 'pvaContents'], { now: now.getTime() }),
    warnings,
    unknown,
    now,
  });
}

function pvaNews({ since, term, limit, now }) {
  const sinceDate = since ? new Date(since) : new Date(now.getTime() - DAY_MS);
  if (Number.isNaN(sinceDate.getTime())) throw new Error(`Fecha inválida en since: ${since}`);
  const result = newsSince({ since: sinceDate, term, limit, now });
  const coverage = read.pvaAnnouncementCoverage();
  const unknown = [
    {
      kind: 'pva_cambios_de_fecha',
      reason: 'Un cambio de fecha de entrega no se registra como novedad: la base guarda la fecha vigente, no su historia. get_pending siempre trae la fecha actual.',
    },
  ];
  if (coverage.withDiscussions > coverage.withPosts) {
    unknown.push({
      kind: 'pva_anuncios',
      reason: `${coverage.withDiscussions - coverage.withPosts} foro(s) de anuncios tienen discusiones cuyo texto todavía no se leyó: un anuncio de ahí no sale en announcements hasta el próximo sync de foros.`,
    });
  }
  return envelope({
    data: result,
    summary: `Desde ${localStamp(result.since)} (${result.scope.label}): ${result.announcements.length} anuncio(s) del profesor con su texto y ${result.changes.length} novedad(es) del aula (tareas nuevas, notas, materiales, vencimientos).`,
    freshness: read.freshnessFor(['pvaForums', 'pvaAssignments', 'pvaGrades', 'pvaContents', 'pvaNotifications'], {
      now: now.getTime(),
    }),
    warnings: [],
    unknown,
    now,
  });
}

function pvaSection({ course, section, now }) {
  const target = resolvePvaCourse(course);
  const { sections, contentsAt } = read.pvaSections(read.LOCAL_USER_ID, target.courseId, {
    sectionNumber: section ?? null,
  });
  const filesByModule = read.pvaFilesByModule(read.LOCAL_USER_ID, target.courseId);
  const linksByModule = read.pvaLinksByModule(read.LOCAL_USER_ID, target.courseId);
  const corpus = read.pvaCorpus();
  const unknown = [];
  const pendientes = corpus.files - corpus.downloaded;
  if (pendientes > 0) {
    unknown.push({
      kind: 'pva_archivos',
      reason: `${pendientes} material(es) todavía no se bajaron: de esos se sabe que existen y cómo se llaman, no qué dicen adentro.`,
    });
  }
  if (!contentsAt) {
    unknown.push({
      kind: 'pva_contenido',
      reason: 'El contenido de esta materia no se ha bajado todavía: no hay secciones que citar.',
    });
  }

  return envelope({
    data: {
      courseId: target.courseId,
      courseShortname: target.shortname ?? null,
      sections: sections.map((entry) => ({
        sectionId: entry.sectionId,
        number: entry.number,
        name: entry.name,
        summary: entry.summary || null,
        modules: entry.modules.map((module) => ({
          cmid: module.cmid,
          modname: module.modname,
          name: module.name,
          url: module.url ?? null,
          // Los label se pintan en la página y no se abren: presentarlos como
          // enlace lleva a un 404.
          inlineOnly: module.noViewLink === 1,
          purpose: module.purpose ?? null,
          description: module.description || null,
          completion: completionLabel(module.completionRule, module.completionState),
          dates: module.dates.map((date) => ({
            kind: date.dataId,
            at: read.pvaIso(date.ts),
            label: date.label ?? null,
          })),
          files: (filesByModule.get(module.cmid) ?? []).map((file) => ({
            fileId: file.fileId,
            filename: file.filename,
            mimetype: file.mimetype ?? null,
            declaredBytes: file.declaredBytes ?? 0,
            downloaded: file.textId != null,
            indexed: Boolean(file.content),
            notIndexedReason: file.textId != null && !file.content ? extractorReason(file.extractor) : null,
          })),
          // Un enlace externo NO es un archivo y nunca lleva el token: sale
          // aparte para que nadie lo trate como material descargable.
          links: (linksByModule.get(module.cmid) ?? []).map((link) => ({
            name: link.name,
            url: link.url,
            host: link.host,
          })),
        })),
      })),
    },
    summary: sections.length
      ? `${target.shortname}: ${sections.length} sección(es), ${sections.reduce((total, entry) => total + entry.modules.length, 0)} elemento(s).`
      : `${target.shortname}: no hay contenido sincronizado de esa materia.`,
    freshness: read.freshnessFor(['pvaContents'], { now: now.getTime() }),
    warnings: [],
    unknown,
    now,
  });
}

// ── Lo que comparten las descripciones ──────────────────────────────────────
// Las descripciones las lee cualquier modelo que se conecte, para cualquier
// estudiante: nombran a "el estudiante", nunca a una persona, y cada término de
// PeopleSoft o de PUCMM se explica donde aparece por primera vez para esa
// herramienta. scripts/test-mcp-tickets.mjs falla si una pasa de 600
// caracteres, nombra al dueño o le faltan title y anotaciones.

const TERM_NOW =
  'Ciclo: su STRM (el código numérico con que PeopleSoft nombra el ciclo, ej. 1940) o su etiqueta ("Septiembre de 2026"). Por defecto el que corre hoy o, entre ciclos, el próximo.';
const TERM_NEXT =
  'STRM del ciclo (código numérico del ciclo en PeopleSoft, ej. 1940). Por defecto el PRÓXIMO ciclo, el de planificación.';
const TERM_PVA_SCOPED =
  'STRM del ciclo (ej. 1940) o "all" para todas las aulas. Por defecto el que corre hoy o, entre ciclos, el próximo.';
const TERM_PVA_ALL = 'STRM del ciclo para acotar (ej. 1940). Por defecto todas las aulas.';
const PVA_COURSE_ARG =
  'El aula: su nombre corto (ej. CSTI-1940-6487, lo trae get_pva_courses), parte del nombre de la materia o su courseId';

// Los sobres de las herramientas de MiCampus que no tienen un contrato propio
// en shared/mcp.ts. Declaran el sobre común y las claves de data que siempre
// vienen, sin cerrar lo de adentro: es la forma estable que un cliente puede
// esperar, y lo que no está declarado pasa igual.
const looseObject = z.object({}).passthrough();
const looseList = z.array(looseObject);
const looseEnvelope = (data) =>
  z
    .object({
      asOf: z.string(),
      data,
      freshness: z.array(z.object({ kind: z.string(), stale: z.boolean(), neverSynced: z.boolean() }).passthrough()),
      warnings: z.array(z.object({ kind: z.string(), detail: z.string() }).passthrough()),
      unknown: z.array(z.object({ kind: z.string(), reason: z.string() }).passthrough()),
    })
    .passthrough();

const overviewEnvelopeSchema = looseEnvelope(
  z
    .object({
      account: looseObject,
      profile: looseObject.nullable(),
      cycle: z.object({ current: looseObject.nullable(), next: looseObject.nullable() }).passthrough(),
      // Absent when the connection may not read them (src/mcp/scope.js).
      enrolled: looseList.optional(),
      enrolledCredits: z.number().optional(),
      gpa: z.object({ value: z.number().nullable() }).passthrough().optional(),
      remainingCredits: z.number().nullable(),
      holds: z.object({ total: z.number(), blocking: z.number() }).passthrough(),
      agent: looseObject,
      sourceProblems: looseList,
    })
    .passthrough()
);
const cycleEnvelopeSchema = looseEnvelope(
  z
    .object({
      terms: looseList,
      current: looseObject.nullable(),
      next: looseObject.nullable(),
      phase: looseObject.nullable(),
      term: looseObject.optional(),
      events: looseList.optional(),
      academicDates: looseList.optional(),
    })
    .passthrough()
);
const scheduleEnvelopeSchema = looseEnvelope(
  z
    .object({
      term: z.string().nullable(),
      termLabel: z.string().nullable(),
      from: z.string(),
      to: z.string(),
      enrolled: looseList,
      blocks: looseList,
      nextClass: looseObject.nullable(),
    })
    .passthrough()
);
const academicsEnvelopeSchema = looseEnvelope(
  z
    .object({
      summary: z.object({ gpa: z.number().nullable() }).passthrough(),
      termSummaries: looseList,
      insights: z.unknown(),
      goals: looseList,
      projection: looseObject.nullable().optional(),
      courses: looseList.optional(),
    })
    .passthrough()
);
const degreeProgressEnvelopeSchema = looseEnvelope(
  z.object({ totals: looseObject.nullable(), career: z.unknown(), groups: looseList }).passthrough()
);
const findCoursesEnvelopeSchema = looseEnvelope(
  z
    .object({ term: z.string().nullable(), courses: looseList, totalMatches: z.number(), truncated: z.boolean() })
    .passthrough()
);
const suggestLoadEnvelopeSchema = looseEnvelope(looseObject.nullable());
const activityEnvelopeSchema = looseEnvelope(z.object({ entries: looseList, connection: z.unknown() }).passthrough());

export const READ_TOOLS = [
  {
    name: 'get_overview',
    config: {
      title: 'Resumen de la carrera',
      description:
        'Resumen del estudiante en MiCampus, el portal oficial (PeopleSoft) de PUCMM: carrera y pénsum (el plan de estudios), ciclo actual y próximo, materias inscritas con créditos, índice acumulado, créditos que faltan, holds, si el agente local de mikampus está corriendo y qué fuentes dejaron de actualizarse (sourceProblems, con la fecha del último dato bueno y el siguiente paso). Úsala primero en cualquier conversación sobre la carrera; el detalle está en get_academics, get_degree_progress y get_schedule. Si hoy cae entre ciclos, las inscritas son las del próximo y el resumen lo dice.',
      inputSchema: {},
      outputSchema: overviewEnvelopeSchema,
    },
    run: overview,
  },
  {
    name: 'get_cycle',
    config: {
      title: 'En qué etapa está el ciclo y sus fechas',
      description:
        'Etapa del ciclo académico (inscripción, modificación, retiro, notas) con las fechas de cada etapa, cada una con su source: la inscripción sale del portal y el resto del calendario académico publicado por PUCMM ("calendario"); academicDates suma las fechas institucionales de los próximos 120 días (pagos, asuetos, exámenes). Úsala para "¿hasta cuándo puedo retirar?" o "¿ya abrió la inscripción?"; clases y entregas están en get_upcoming. Varias etapas pueden estar abiertas a la vez: `open` es la lista real y `phase` solo el título. Una etapa sin fecha publicada sale en unknown, nunca estimada.',
      inputSchema: { term: z.string().optional().describe(TERM_NOW) },
      outputSchema: cycleEnvelopeSchema,
    },
    run: ({ term, now, scope }) => cycle({ term: term ?? null, now, scope }),
  },
  {
    name: 'get_schedule',
    config: {
      title: 'Qué tengo hoy o esta semana',
      description:
        'Las clases del estudiante con día, hora y aula, expandidas a fechas concretas entre from y to, más la próxima clase y las materias inscritas con sus componentes (LEC teoría, PRA práctica, LAB laboratorio: una materia puede ocupar una fila por componente). Úsala para "¿qué tengo hoy?" o "¿esta semana?"; las entregas del aula están en get_pending. Si las clases del ciclo empiezan después del rango, el resumen dice cuándo. Una sección o un profesor en null significa "no se sabe" (unknown dice por qué), no "no tiene".',
      inputSchema: {
        term: z.string().optional().describe(TERM_NOW),
        from: z.string().optional().describe('Fecha ISO YYYY-MM-DD; por defecto hoy'),
        to: z.string().optional().describe('Fecha ISO YYYY-MM-DD; por defecto dentro de 7 días'),
      },
      outputSchema: scheduleEnvelopeSchema,
    },
    run: ({ term, from, to, now }) => schedule({ term: term ?? null, from: from ?? null, to: to ?? null, now }),
  },
  {
    name: 'get_academics',
    config: {
      title: 'Índice y notas oficiales',
      description:
        'Las notas oficiales del expediente en MiCampus: índice acumulado (promedio ponderado por créditos, de 0 a 4), índice por ciclo, señales del histórico (tendencia, áreas, materias repetidas) y las metas de índice del estudiante con su veredicto y proyección. Úsala para "¿cómo voy de índice?" o "¿llego a mi meta?"; la nota que el profesor lleva en el aula es otra y sale de get_pva_grades. includeCourses agrega el histórico materia por materia, que es grande. Sin créditos calificados el índice es null, no cero.',
      inputSchema: { includeCourses: z.boolean().optional().describe('Incluir el histórico materia por materia (respuesta grande)') },
      outputSchema: academicsEnvelopeSchema,
    },
    run: ({ includeCourses, now, scope }) => academics({ includeCourses: Boolean(includeCourses), now, scope }),
  },
  {
    name: 'get_degree_progress',
    config: {
      title: 'Qué falta del pénsum',
      description:
        'Qué le falta al estudiante del pénsum (el plan de estudios de su carrera), por bloque (período o grupo de electivas): créditos, materias pendientes y si cada una se oferta en el ciclo consultado, más la trayectoria (ciclos restantes, egreso estimado). Úsala para "¿qué me falta para graduarme?"; para secciones concretas, find_courses, y para una carga armada, suggest_load. offered sale del catálogo local: si ese ciclo no se barrió, false no prueba que no se oferte. Si el informe de avance nunca se leyó, groups viene vacío y unknown lo dice.',
      inputSchema: {
        status: z.enum(['pending', 'all']).optional().describe('pending (por defecto): solo lo que falta; all: también lo aprobado'),
        term: z
          .string()
          .optional()
          .describe('STRM del ciclo contra el que se mira la oferta (ej. 1940); por defecto el actual o, entre ciclos, el próximo'),
      },
      outputSchema: degreeProgressEnvelopeSchema,
    },
    run: ({ status, term, now, scope }) => degreeProgress({ status: status ?? 'pending', term: term ?? null, now, scope }),
  },
  {
    name: 'find_courses',
    config: {
      title: 'Qué puedo inscribir',
      description:
        'Busca materias y secciones en el catálogo local de un ciclo, con cupo, horario, profesor, número de clase (classNbr, el que pide el carrito) y el choque contra lo que el estudiante ya tiene inscrito. Por defecto mira el PRÓXIMO ciclo, el de planificación; para una propuesta de carga armada, suggest_load. Si ese ciclo nunca se barrió completo, warnings lo dice, y entonces que una materia no aparezca no significa que no se oferte. El campus solo sale si el portal lo escribió, y los prerrequisitos no se conocen.',
      inputSchema: {
        term: z.string().optional().describe(TERM_NEXT),
        codes: z.array(z.string()).optional().describe('Códigos canónicos exactos, sigla y número: ej. ICC-303'),
        query: z.string().optional().describe('Texto libre sobre código y título'),
        onlyPending: z.boolean().optional().describe('Solo materias que el pénsum del estudiante tiene pendientes'),
        fitsSchedule: z.boolean().optional().describe('Solo secciones que no chocan con el horario inscrito'),
        maxResults: z.number().int().min(1).max(100).optional().describe('Por defecto 25; truncated dice si quedaron más'),
      },
      outputSchema: findCoursesEnvelopeSchema,
    },
    run: ({ term, codes, query, onlyPending, fitsSchedule, maxResults, now, scope }) =>
      findCourses({
        term: term ?? null,
        codes: codes ?? null,
        query: query ?? null,
        onlyPending: Boolean(onlyPending),
        fitsSchedule: Boolean(fitsSchedule),
        maxResults: maxResults ?? 25,
        now,
        scope,
      }),
  },
  {
    name: 'suggest_load',
    config: {
      title: 'Qué debería inscribir',
      description:
        'Propone qué inscribir en un ciclo: una combinación de materias que avanza primero el período más atrasado del pénsum, con secciones que caben juntas en el horario y sin pasar de maxCredits. Úsala para "¿qué debería tomar?"; para explorar opciones una por una, find_courses. Por defecto el próximo ciclo, y solo propone sobre el catálogo local: si ese ciclo no se barrió, warnings lo dice. No verifica prerrequisitos, no guarda nada y no toca el portal.',
      inputSchema: {
        term: z.string().optional().describe(TERM_NEXT),
        maxCredits: z.number().min(1).max(40).optional().describe('Tope de créditos de la propuesta; por defecto 21'),
      },
      outputSchema: suggestLoadEnvelopeSchema,
    },
    run: ({ term, maxCredits, now, scope }) => suggestLoad({ term: term ?? null, maxCredits: maxCredits ?? 21, now, scope }),
  },
  {
    name: 'get_blockers',
    config: {
      title: 'Qué me está frenando',
      description:
        'Lista ordenada por urgencia de lo que frena al estudiante ahora en MiCampus: holds (bloqueos administrativos del portal), ventana de inscripción por cerrar o cerrada del ciclo actual o el próximo, secciones cerradas en el carrito, datos viejos o nunca leídos, agente apagado e inconsistencias de datos. Úsala antes de inscribir o cuando algo "no deja"; las tareas del aula están en get_pending. Un hold con severity unknown puede bloquear: el portal no dijo si lo hace.',
      inputSchema: {},
      outputSchema: blockersEnvelopeSchema,
    },
    run: blockers,
  },
  {
    name: 'get_upcoming',
    config: {
      title: 'Qué viene',
      description:
        'Lista plana de fechas próximas con id estable, precisión y procedencia: clases, inicio y fin de ciclo, apertura y cierre de inscripción, inscripciones programadas, y tareas y foros del aula sin entregar. Úsala para alimentar un calendario o un asistente de recordatorios, porque el id no cambia entre llamadas; lo vencido, los cuestionarios y los anuncios están en get_pending, y el retiro y la modificación en get_cycle. Si allDay es true no hay hora publicada, y no cabe un recordatorio a hora fija.',
      inputSchema: { horizonDays: z.number().int().min(1).max(120).optional().describe('Días hacia adelante; por defecto 14') },
      outputSchema: upcomingEnvelopeSchema,
    },
    run: ({ horizonDays, now, scope }) => upcoming({ horizonDays: horizonDays ?? 14, now, scope }),
  },
  {
    name: 'get_pva_courses',
    config: {
      title: 'Mis materias en el aula (PVA)',
      description:
        'Las aulas del estudiante en la PVA (el aula virtual Moodle de PUCMM) de un ciclo: su nombre corto CSTI-<STRM>-<número de clase>, la materia de MiCampus que le corresponde (micampusCode), los profesores conocidos, tareas totales y entregadas y si el libro de calificaciones es legible. Úsala para obtener el courseId o el nombre corto que piden las otras herramientas de la PVA; horario, inscripción y notas oficiales están en MiCampus. otherCycles cuenta las aulas de otros ciclos, y hiddenInDashboard true significa que el sync no la refresca. El correo del profesor no se conoce.',
      inputSchema: {
        term: z.string().optional().describe(TERM_PVA_SCOPED),
      },
      outputSchema: pvaCoursesEnvelopeSchema,
    },
    run: ({ term, now, scope }) => pvaCourses({ term: term ?? null, now, scope }),
  },
  {
    name: 'get_pending',
    config: {
      title: 'Qué tengo pendiente en el aula',
      description:
        'Los pendientes del aula para un recordatorio: tareas, foros con fecha y cuestionarios de la PVA desde hace overdueDays días hasta dentro de days días, cada uno con fecha en ISO (UTC) y en hora de Santo Domingo (dueLocal), su estado (entregada, respondido, vencida, sin acceso, desconocido) y el enlace. Úsala para "¿qué tengo que entregar?", incluido lo vencido; get_pva_due solo mira hacia adelante y suma el calendario del aula. Lo ya hecho se oculta salvo includeDone, y un estado desconocido no se lee como entregado.',
      inputSchema: {
        days: z.number().int().min(1).max(120).optional().describe('Hacia adelante; por defecto 14'),
        overdueDays: z.number().int().min(0).max(120).optional().describe('Hacia atrás, para lo vencido sin hacer; por defecto 14'),
        term: z.string().optional().describe(TERM_PVA_SCOPED),
        includeDone: z.boolean().optional().describe('Incluir lo ya entregado o hecho; por defecto false'),
      },
      outputSchema: pendingEnvelopeSchema,
    },
    run: ({ days, overdueDays, term, includeDone, now }) =>
      pending({ days: days ?? 14, overdueDays: overdueDays ?? 14, term: term ?? null, includeDone: Boolean(includeDone), now }),
  },
  {
    name: 'get_pva_news',
    config: {
      title: 'Qué hay de nuevo en el aula',
      description:
        'Lo nuevo en la PVA desde una fecha, para un resumen diario: los anuncios que el profesor publicó en el tablón, con texto completo y autor, y lo que el sync detectó (tarea nueva, nota publicada o cambiada, material nuevo, tarea por vencer), cada uno con enlace. Úsala con since = la hora del último resumen; para la campanita de avisos clasificada, get_pva_announcements. Por defecto desde hace 24 horas. Un cambio de fecha de entrega no se registra como novedad.',
      inputSchema: {
        since: z.string().optional().describe('Fecha o fecha y hora ISO; por defecto hace 24 horas'),
        term: z.string().optional().describe(TERM_PVA_SCOPED),
        limit: z.number().int().min(1).max(200).optional().describe('Por defecto 50 por lista'),
      },
      outputSchema: pvaNewsEnvelopeSchema,
    },
    run: ({ since, term, limit, now }) => pvaNews({ since: since ?? null, term: term ?? null, limit: limit ?? 50, now }),
  },
  {
    name: 'get_pva_due',
    config: {
      title: 'Qué vence en el aula',
      description:
        'Lo que vence en la PVA en los próximos days días: tareas, foros con fecha, cuestionarios (kind quiz, por su cierre) y eventos del calendario del aula, unidos por cmid (el id de la actividad en Moodle), con estado de entrega y hora local (dueLocal). Solo mira hacia adelante: lo vencido sin entregar está en get_pending. Por defecto todas las aulas, porque las fechas ya filtran. El calendario de la PVA solo publica lo que tiene acción pendiente, así que el estado de lo ya entregado sale de la tarea.',
      inputSchema: {
        days: z.number().int().min(1).max(60).optional().describe('Días hacia adelante; por defecto 7'),
        term: z.string().optional().describe(TERM_PVA_ALL),
      },
      outputSchema: pvaDueEnvelopeSchema,
    },
    run: ({ days, term, now }) => pvaDue({ days: days ?? 7, term: term ?? null, now }),
  },
  {
    name: 'get_pva_assignment',
    config: {
      title: 'Estado de una tarea',
      description:
        'El estado real de una tarea de la PVA: si está entregada y si fue tarde, si todavía se puede editar, hasta cuándo se acepta, y la nota y el comentario que puso el profesor en el aula. Úsala antes de afirmar que algo está entregado o antes de preparar una entrega; la lista de tareas está en get_pending. Se busca por assignmentId, cmid o parte del nombre; si el nombre coincide con varias, devuelve las opciones en vez de elegir.',
      inputSchema: {
        assignmentId: z.number().int().optional().describe('El id de la tarea (assignmentId), el que trae get_pva_due'),
        cmid: z.number().int().optional().describe('El id de la actividad en Moodle, de get_pva_section'),
        query: z.string().min(2).optional().describe('Parte del nombre de la tarea'),
      },
      outputSchema: pvaAssignmentEnvelopeSchema,
    },
    run: pvaAssignment,
  },
  {
    name: 'get_pva_grades',
    config: {
      title: 'Notas del aula de una materia',
      description:
        'El libro de calificaciones que el profesor lleva en la PVA para una materia, ítem por ítem y con su total. NO es el expediente: la nota oficial sale de get_academics y no tiene por qué coincidir, así que ante "¿cuánto saqué?" aclara de cuál de las dos se habla. Si el profesor ocultó su libro, unknown lo dice en vez de contestar que no hay notas.',
      inputSchema: {
        course: z.string().min(2).describe(PVA_COURSE_ARG),
      },
      outputSchema: pvaGradesEnvelopeSchema,
    },
    run: pvaGrades,
  },
  {
    name: 'get_pva_announcements',
    config: {
      title: 'Avisos y anuncios del aula',
      description:
        'Dos listas del aula. items: los avisos recientes de la campanita de la PVA, clasificados (anuncio, solo si viene del foro de anuncios; mensaje_de_foro; tarea_por_vencer; tarea; otro), con body = el texto completo cuando el foro ya se leyó y preview = el resumen corto de la PVA. teacherAnnouncements: lo publicado en el tablón de anuncios, con autor y texto, haya generado aviso o no. Úsala para "¿qué dijo el profesor?"; para lo nuevo desde una fecha, get_pva_news. Un anuncio sin body dice en unknown por qué.',
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().describe('Por defecto 20'),
        term: z.string().optional().describe(TERM_PVA_ALL),
      },
      outputSchema: pvaAnnouncementsEnvelopeSchema,
    },
    run: ({ limit, term, now }) => pvaAnnouncements({ limit: limit ?? 20, term: term ?? null, now }),
  },
  {
    name: 'get_pva_forum',
    config: {
      title: 'Un foro de la materia con lo que dijeron los compañeros',
      description:
        'Un foro de la PVA (de estudiantes o el tablón de anuncios) con su consigna, su fecha y cada mensaje guardado, con autor y texto, agrupado por discusión; answeredByMe dice si el estudiante ya publicó. Úsala para redactar un aporte que no repita lo que dijeron los compañeros, o para leer un hilo entero. Se pide por forumId, cmid o parte del nombre, y varias coincidencias se devuelven para elegir. Refleja el último sync de foros y no publica nada; get_pva_discussions, donde exista, lee en vivo.',
      inputSchema: {
        forumId: z.number().int().optional().describe('El id del foro en Moodle (forumId)'),
        cmid: z.number().int().optional().describe('El id de la actividad en Moodle, de get_pva_section'),
        query: z.string().min(2).optional().describe('Parte del nombre del foro'),
      },
      outputSchema: pvaForumEnvelopeSchema,
    },
    run: pvaForum,
  },
  {
    name: 'get_pva_section',
    config: {
      title: 'Contenido de una materia',
      description:
        'Las secciones (unidades o semanas) de una materia en la PVA con lo que hay dentro, en el orden del profesor: tareas, archivos, enlaces, páginas, foros y cuestionarios, con sus fechas, su cmid y el fileId de cada archivo. Úsala para ver el temario o ubicar un material; para leerlo, get_pva_file, y para buscar dentro, search_pva_files. Un archivo sin descargar existe y tiene nombre, pero no se sabe qué dice.',
      inputSchema: {
        course: z.string().min(2).describe(PVA_COURSE_ARG),
        section: z.number().int().min(0).optional().describe('Número de sección; sin él, todas'),
      },
      outputSchema: pvaSectionsEnvelopeSchema,
    },
    run: pvaSection,
  },
  {
    name: 'search_pva_files',
    config: {
      title: 'Buscar dentro de los materiales del aula',
      description:
        'Busca texto dentro de los PDF, documentos, presentaciones y páginas que el profesor subió a la PVA, sobre la copia local ya descargada, y devuelve el fragmento, el archivo (fileId) y la materia. Úsala para una pregunta concreta sobre el material; para leer un documento entero, get_pva_file. Varias palabras se buscan todas juntas. La respuesta dice cuántos materiales hay indexados: con cero, no encontrar nada no significa que el tema no esté.',
      inputSchema: {
        query: z.string().min(2).describe('Palabras a buscar dentro de los documentos'),
        limit: z.number().int().min(1).max(50).optional().describe('Por defecto 20'),
      },
      outputSchema: pvaSearchEnvelopeSchema,
    },
    run: ({ query, limit, now }) => pvaSearch({ query, limit: limit ?? 20, now }),
  },
  {
    name: 'get_pva_file',
    config: {
      title: 'Leer un material del aula',
      description:
        'El texto extraído de un material de la PVA, por partes: mientras la respuesta traiga nextOffset, el documento sigue, y se pide el resto con offset. Úsala después de search_pva_files o get_pva_section para leer entero lo que la búsqueda solo muestra a fragmentos; se pide por fileId o parte del nombre, y varias coincidencias se devuelven para elegir. Nunca devuelve el archivo. Distingue "no se descargó" de "se descargó y no dejó texto", y en un libro o dataset avisa cuántas llamadas costaría recorrerlo.',
      inputSchema: {
        fileId: z.number().int().optional().describe('El id del material, de search_pva_files o get_pva_section'),
        query: z.string().min(2).optional().describe('Parte del nombre del archivo'),
        course: z.string().min(2).optional().describe('Nombre corto de la materia, para desambiguar por nombre'),
        offset: z.number().int().min(0).optional().describe('Desde qué carácter seguir leyendo; por defecto 0'),
        maxChars: z.number().int().min(500).max(40_000).optional().describe('Por defecto 20000'),
      },
      outputSchema: pvaFileEnvelopeSchema,
    },
    run: pvaFile,
  },
  {
    name: 'get_activity',
    config: {
      title: 'Qué hizo mikampus',
      description:
        'El historial de mikampus, de lo más reciente a lo más viejo: las acciones que ejecutó sobre la matrícula con la respuesta literal del portal, y las sincronizaciones con su resultado. Úsala para comprobar si una inscripción, una baja o un sync de verdad ocurrió y qué contestó el portal. Si mikampus nunca ejecutó una acción, unknown lo dice.',
      inputSchema: { limit: z.number().int().min(1).max(100).optional().describe('Cuántos eventos; por defecto 20') },
      outputSchema: activityEnvelopeSchema,
    },
    run: ({ limit, now, scope }) => activity({ limit: limit ?? 20, now, scope }),
  },
].map((tool) => ({ ...tool, run: withinScope(tool.run) }));

// El glosario, como recurso y no como herramienta: se carga una vez por
// conversación y evita que el agente vuelva a adivinar vocabulario en cada
// pregunta.
export const ABOUT_RESOURCE = `# mikampus, para un agente

mikampus es una herramienta local que lee los portales de PUCMM con la cuenta
del propio estudiante, el que instaló mikampus y lo conectó a esta IA. Las
herramientas de lectura contestan desde una base SQLite local que llena el
agente de mikampus (el proceso que sincroniza en segundo plano); no consultan
el portal en vivo. Las del carril de escritura, si este servidor las expone, sí
le piden al agente que vaya al portal.

## Vocabulario

- MiCampus: el portal académico oficial de PUCMM, hecho en PeopleSoft.
- PVA: el aula virtual de PUCMM, un Moodle (campusvirtual).
- STRM: el código numérico con que PeopleSoft nombra un ciclo, por ejemplo 1930.
- Etiqueta: el nombre del ciclo en español, por ejemplo "Septiembre de 2026".
  Las dos formas conviven; el identificador que usa la app es el STRM si existe.
- Pénsum: el plan de estudios de la carrera, con sus períodos y electivas.
- Índice: el promedio de notas ponderado por créditos, de 0 a 4.
- LEC / PRA / LAB: componentes de una misma materia (teoría, práctica,
  laboratorio). Una materia inscrita puede ocupar dos filas del horario, una
  por componente.
- classNbr: el número de clase con que PeopleSoft identifica una sección
  concreta en un ciclo; es lo que piden el carrito y la baja.
- Hold: un bloqueo administrativo del portal. severity 'unknown' NO significa
  que no bloquee: significa que el portal no dijo si bloquea.
- W: la marca de retiro que una baja puede dejar en el récord, según la fecha.
- precision 'date': el portal publicó una fecha sin hora. No hay hora que citar.
- Aula: un curso de la PVA. Su nombre corto es CSTI-<STRM>-<número de clase>,
  así que de ahí sale su ciclo y la materia de MiCampus que le corresponde.
- courseId, cmid, fileId: ids de Moodle del aula, de una actividad dentro del
  aula y de un material descargado. Salen de get_pva_courses, get_pva_section
  y search_pva_files.

## Qué ciclo usa cada herramienta si no recibe term

- get_overview, get_schedule, get_cycle, get_pva_courses, get_pending y
  get_pva_news: el ciclo que corre hoy; si hoy cae entre ciclos, el próximo. El
  resumen de cada respuesta dice cuál usó.
- find_courses y suggest_load: el PRÓXIMO ciclo, que es el de planificación.
- get_pva_due y get_pva_announcements: todas las aulas, porque ya filtran por
  fecha; term las acota.
- term="all" en las herramientas del aula quita el filtro de ciclo.

## Para un recordatorio diario

1. get_pending: lo que vence y lo vencido sin hacer, con hora local y enlace.
2. get_pva_news con since = el último recordatorio: anuncios con su texto y lo
   nuevo del aula.
3. get_cycle: las fechas del calendario académico (retiro, pagos, asuetos).

## Dos fuentes, dos cosas distintas

mikampus lee dos plataformas y no significan lo mismo:

- **MiCampus (PeopleSoft)**: el expediente. Horario, aula y profesor de la
  sección, inscripción y carrito, pénsum y avance, deuda, índice académico,
  asistencia y las notas OFICIALES. Herramientas sin prefijo: get_overview,
  get_schedule, get_academics, get_degree_progress...
- **La PVA (el Moodle, campusvirtual)**: el aula. Tareas y entregas, material
  de clase, foros, avisos del profesor y su libro de calificaciones.
  Herramientas con prefijo get_pva_.

La confusión cara es la nota. La nota de la PVA es la que el profesor lleva en
su aula; la de MiCampus es la del expediente. No tienen por qué coincidir, y una
no reemplaza a la otra. Si alguien pregunta "cuánto saqué", hay que saber cuál
de las dos está preguntando.

La PVA **no** tiene horario, aula, matrícula, pénsum, deuda, índice ni
asistencia: nada de eso existe en esa plataforma, así que no se busca ahí.

## Lo que mikampus NO sabe

- El campus de una sección del catálogo, salvo que el portal lo haya escrito.
  El número de sección no es una fuente: esa convención no está publicada.
- Los prerrequisitos de una materia: el portal no los expone.
- Las fechas de modificación de inscripción, inscripción tardía, retiro parcial,
  retiro total y publicación de notas cuando el calendario académico publicado
  no las trae para ese ciclo. get_cycle las proyecta del calendario cuando están.
- El texto de un anuncio de la PVA cuyo foro todavía no se leyó, o de un aula
  oculta en el tablero (el sync no la refresca). get_pva_announcements dice en
  unknown cuándo pasa.
- El correo del profesor: la PVA no deja listar participantes y MiCampus solo da
  el nombre. Nunca se arma un correo a partir del nombre.
- Si el estudiante ya hizo el intento de un cuestionario cuyo profesor no
  activó la finalización.
- Los cambios de fecha de entrega: se guarda la fecha vigente, no su historia.
- Lo que hay adentro de un archivo del aula que todavía no se descargó, o que
  no dejó texto: una imagen o un PDF escaneado se guardan igual, pero no se
  pueden buscar por dentro sin OCR. La herramienta search_pva_files dice
  cuántos materiales quedaron así, y get_pva_file distingue "no se bajó" de
  "se bajó y no dejó texto" en vez de contestar vacío en los dos casos.
- Si una tarea de la PVA está entregada, mientras no se haya consultado su
  estado. La respuesta lo dice en unknown en vez de asumir que no lo está.

## Los materiales del aula

search_pva_files busca por dentro de los PDF, documentos y presentaciones ya
descargados y devuelve el fragmento donde aparece el término, con el fileId de
cada uno. get_pva_file toma ese fileId y devuelve el texto completo, por partes
de 20 000 caracteres: cuando el sobre trae nextOffset, el documento sigue. El
fichero en sí nunca sale: lo que se sirve es el texto extraído.

No todo material se lee entero. Entre los de una materia hay libros de texto y
datasets de cientos de miles de caracteres, y el sobre avisa con
pva_material_enorme cuántas llamadas costaría recorrerlo. Para una pregunta
concreta, buscar el pasaje es el camino; leer de punta a punta es para una
lectura de clase.

## Cómo leer una respuesta

Toda herramienta de lectura devuelve asOf, data, freshness, warnings y unknown.
Antes de afirmar algo, mira freshness (si dice stale o neverSynced, dilo) y
unknown (lo que está ahí no se sabe y no se estima). Si el carril de escritura
está disponible, sync_now relee una fuente vieja antes de contestar.

## Escribir en el portal

Solo existe si este servidor se arrancó con el carril de escritura o el de
acción. Nada se ejecuta sin el sí explícito del estudiante a un preview concreto
o, en el carril de acción, sin el código de 6 dígitos que le llega al teléfono.
Lo que no se deshace (inscribir, dar de baja, entregar, publicar) lo dice cada
herramienta en su descripción.
`;

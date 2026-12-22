import { db, logSync } from '../db.js';
import { splitCourseCode, courseCodeToString } from '../shared/courseCode.ts';
import { summarizeGrades, termSortKey } from '../shared/gpa.ts';
import { knownSubjects } from './browseCatalog.js';
import { scrapedCourseHistorySchema } from '../shared/schemas.ts';

// Notas e índice académico, leídos de My Course History.
//
// Confirmado contra HTML real (fixtures/recon-course-history.html y
// recon-grades-past.html):
//
//   1. Course History lista TODO el histórico con código, título, término,
//      nota, créditos y estado, en UNA pantalla. Es la fuente: recorrer View My
//      Grades sería una carga por término para los mismos datos.
//   2. No se llega por URL. Adivinar el componente (SS_MY_CRSEHIST.GBL)
//      devuelve "You are not authorized for this page": el acceso es el
//      dropdown "Academics" del Centro del Alumnado, opción 2050 + botón GO.
//   3. El estado sale del alt del icono: Taken / In Progress / Transferred.
//      Sin nota y "In Progress" = cursando ahora.
//   4. El índice NO se scrapea de acá: Course History no trae grade points.
//      Se calcula con shared/gpa.ts, que reproduce exactamente los totales que
//      el portal publica (ver test-grades-parser.mjs).

export const STUDENT_CENTER_URL =
  'https://micampus.pucmm.edu.do/psp/cs92pro/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL?Page=SSS_STUDENT_CENTER&Action=U';

export const MORE_ACADEMICS_SELECT = 'DERIVED_SSS_SCL_SSS_MORE_ACADEMICS';
export const COURSE_HISTORY_OPTION = '2050';

// View My Grades: no da las notas de todos los términos (abre en el que está
// en curso), pero sí publica los totales que la universidad calcula. Se leen
// para contrastarlos con los nuestros — ver checkAgainstPortal.
export const GRADES_URL =
  'https://micampus.pucmm.edu.do/psp/cs92pro/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSR_SSENRL_GRADE.GBL?FolderPath=PORTAL_ROOT_OBJECT.CO_EMPLOYEE_SELF_SERVICE.HCCC_ENROLLMENT.HC_SSR_SSENRL_GRADE_GBL&IsFolder=false&IgnoreParamTempl=FolderPath%2cIsFolder';

// Corre dentro del browser vía evaluate(): no puede cerrar sobre nada del
// módulo. Devuelve filas crudas; interpretarlas es trabajo de node, que es lo
// que permite probar el parser contra el fixture sin portal.
export function extractCourseHistory() {
  const strip = (el) => (el ? el.textContent.replace(/\s+/g, ' ').replace(/ /g, ' ').trim() : null);

  const rows = [];
  // Regex exacto de id: `[id^="CRSE_NAME$"]` también atraparía los wrappers
  // CRSE_NAME$span$N y duplicaría cada fila (la trampa del class search).
  for (const el of document.querySelectorAll('[id]')) {
    const m = el.id.match(/^CRSE_NAME\$(\d+)$/);
    if (!m) continue;
    const i = m[1];
    const img = document.querySelector(`[id="win0divCRSE_STATUS$${i}"] img`);
    rows.push({
      rawName: strip(el),
      title: strip(document.getElementById(`CRSE_LINK$span$${i}`)) || strip(document.getElementById(`CRSE_LINK$${i}`)),
      term: strip(document.getElementById(`CRSE_TERM$${i}`)),
      grade: strip(document.getElementById(`CRSE_GRADE$${i}`)) || null,
      units: strip(document.getElementById(`CRSE_UNITS$${i}`)),
      statusAlt: img ? img.getAttribute('alt') : null,
      statusSrc: img ? img.getAttribute('src') : null,
    });
  }
  return { rows };
}

function normalizeStatus({ statusAlt, statusSrc }) {
  const hay = `${statusAlt ?? ''} ${statusSrc ?? ''}`.toUpperCase();
  if (/IN.?PROGRESS|ENROLLED/.test(hay)) return 'in_progress';
  if (/TRANSFER/.test(hay)) return 'transferred';
  return 'taken';
}

export function parseCourseHistory(rows, { knownSubjects: subjects = [] } = {}) {
  const courses = [];
  for (const row of rows) {
    // "ICC ICC302" → subject del listado + código crudo. La misma regla que el
    // class search, el browse catalog y el advisement: el código canónico tiene
    // que salir idéntico de las cuatro pantallas o no se pueden cruzar.
    const m = (row.rawName ?? '').match(/^([A-Z0-9-]{1,6})\s+(\S+)$/);
    if (!m) continue;
    const code = splitCourseCode(m[2], { subjectHint: m[1], knownSubjects: subjects });
    if (!code) continue;

    const units = Number.parseFloat(row.units);
    courses.push({
      code: courseCodeToString(code),
      subject: code.subject,
      catalogNbr: code.catalogNbr,
      title: row.title || null,
      term: row.term || null,
      grade: row.grade || null,
      units: Number.isFinite(units) ? units : null,
      status: normalizeStatus(row),
    });
  }
  return scrapedCourseHistorySchema.parse({ courses }).courses;
}

// ── Los totales que publica el portal ───────────────────────────────────────
// La tabla "Term Statistics" de View My Grades, con dos columnas: el término
// (STATS_ENRL) y el acumulado (STATS_CUMS).
//
// No se puede leer por índice fijo. Las filas se corren según lo que exista:
// "In Progress" solo aparece si hay créditos en curso, así que "= GPA" cae en
// el índice 13 en el término en curso y en el 12 en uno cerrado. Leer
// STATS_CUMS$13 a ciegas devuelve el número de otra fila.
export function extractGradeStats() {
  const strip = (el) => (el ? el.textContent.replace(/\s+/g, ' ').replace(/ /g, ' ').trim() : '');

  const rows = [];
  for (const el of document.querySelectorAll('[id]')) {
    const m = el.id.match(/^DERIVED_SSS_GRD_DESCR1\$(\d+)$/);
    if (!m) continue;
    const i = m[1];
    rows.push({
      label: strip(el),
      enrl: strip(document.getElementById(`STATS_ENRL$${i}`)),
      cums: strip(document.getElementById(`STATS_CUMS$${i}`)),
    });
  }

  // El término titula el bloque ("Class Grades - Enero de 2026"). Acá el
  // encabezado es .PSGROUPBOXLABEL — .PAGROUPDIVIDER es de otras pantallas.
  const heading = [...document.querySelectorAll('.PSGROUPBOXLABEL')]
    .map((e) => e.textContent.replace(/\s+/g, ' ').replace(/ /g, ' ').trim())
    .find((t) => /class grades/i.test(t));

  return { termLabel: (heading ?? '').replace(/^class grades\s*-\s*/i, '') || null, rows };
}

const num = (raw) => {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : null;
};

// "Taken" y "Passed" aparecen DOS veces: una bajo "Units Toward GPA:" y otra
// bajo "Units Not for GPA:". Emparejar por etiqueta suelta mezcla las dos y
// mete al índice créditos que la universidad no cuenta. La sección se arrastra
// mientras se recorren las filas en orden.
export function parseGradeStats({ termLabel, rows }) {
  const term = {};
  const cumulative = {};
  let section = null;

  const put = (key, row) => {
    term[key] = num(row.enrl);
    cumulative[key] = num(row.cums);
  };

  for (const row of rows) {
    const label = row.label.toLowerCase().replace(/\s+/g, ' ').trim();
    // Los encabezados de sección llevan dos puntos; "/ Units Taken Toward GPA"
    // no, y por eso no se confunde con el encabezado "Units Toward GPA:".
    if (/^units toward gpa:$/.test(label)) {
      section = 'gpa';
      continue;
    }
    if (/^units not for gpa:$/.test(label)) {
      section = 'notForGpa';
      continue;
    }
    if (/^gpa calculation$/.test(label)) {
      section = 'calc';
      continue;
    }

    if (section === 'gpa') {
      if (label === 'taken') put('unitsTowardGpa', row);
      else if (label === 'passed') put('unitsPassed', row);
      else if (label === 'in progress') put('unitsInProgress', row);
    } else if (section === 'calc') {
      if (label === 'total grade points') put('gradePoints', row);
      else if (label === '= gpa') put('gpa', row);
    }
  }

  return { termLabel: termLabel ?? null, term, cumulative };
}

// El acumulado que publica el portal se guarda, no solo se compara: es el
// baseline de toda proyección (P5 §1). Nuestro cálculo por materias queda como
// auditoría — si los dos discrepan, la app lo dice y deja de proyectar.
export function saveOfficialTotals(userId, cumulative, termLabel = null) {
  if (!cumulative) return null;
  db.prepare(
    `INSERT INTO gpa_official (user_id, gpa, units_toward_gpa, grade_points, units_passed, term_label, captured_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       gpa = excluded.gpa, units_toward_gpa = excluded.units_toward_gpa,
       grade_points = excluded.grade_points, units_passed = excluded.units_passed,
       term_label = excluded.term_label, captured_at = datetime('now')`
  ).run(
    userId,
    cumulative.gpa ?? null,
    cumulative.unitsTowardGpa ?? null,
    cumulative.gradePoints ?? null,
    cumulative.unitsPassed ?? null,
    termLabel
  );
  return cumulative;
}

export function readOfficialTotals(userId) {
  const row = db
    .prepare(
      `SELECT gpa, units_toward_gpa AS unitsTowardGpa, grade_points AS gradePoints,
              units_passed AS unitsPassed, term_label AS termLabel, captured_at AS capturedAt
       FROM gpa_official WHERE user_id = ?`
    )
    .get(userId);
  return row ?? null;
}

// El índice de mikampus se calcula; el del portal se lee. Si no coinciden, la
// universidad cambió una regla (la escala, qué nota cuenta, cómo trata una
// repetida) y todo lo que dependa del cálculo —el what-if incluido— está
// mintiendo. Mejor decirlo que mostrar un número plausible y falso.
//
// Los créditos y los puntos tienen que dar EXACTO. El índice se compara con
// tolerancia porque el portal lo publica con un decimal de precisión: dice
// 2.900 donde 400/139 da 2.8777.
export function checkAgainstPortal(computed, portalCumulative) {
  const mismatches = [];
  for (const key of ['unitsTowardGpa', 'gradePoints', 'unitsPassed']) {
    const mine = computed[key];
    const theirs = portalCumulative[key];
    if (theirs === null || theirs === undefined) continue;
    if (Math.abs(mine - theirs) > 0.001) mismatches.push(`${key}: mikampus ${mine} vs portal ${theirs}`);
  }
  if (computed.gpa !== null && portalCumulative.gpa !== null && portalCumulative.gpa !== undefined) {
    if (Math.abs(computed.gpa - portalCumulative.gpa) > 0.05) {
      mismatches.push(`gpa: mikampus ${computed.gpa.toFixed(3)} vs portal ${portalCumulative.gpa}`);
    }
  }
  return mismatches;
}

// Las notas agrupadas por término, del más reciente al más viejo, con el
// índice de cada uno. Es lo que dibuja el tab Notas y el sparkline.
export function termSummaries(courses) {
  const byTerm = new Map();
  for (const c of courses) {
    if (!c.term) continue;
    if (!byTerm.has(c.term)) byTerm.set(c.term, []);
    byTerm.get(c.term).push(c);
  }

  const terms = [...byTerm.entries()].map(([term, termCourses]) => ({
    term,
    sortKey: termSortKey(term),
    courses: termCourses,
    ...summarizeGrades(termCourses),
  }));

  // Del más reciente al más viejo. Los que no parsean van al final en vez de
  // ensuciar el orden de los que sí.
  return terms.sort((a, b) => {
    if (a.sortKey === null) return 1;
    if (b.sortKey === null) return -1;
    return b.sortKey.localeCompare(a.sortKey);
  });
}

// `optional` distingue "esto tiene que estar o no hay nada que leer" de "quiero
// saber si está". Sin esa distinción, una pantalla que cargó bien pero todavía
// no tiene datos era indistinguible de una que no cargó.
async function findFrame(page, selector, { timeout = 30000, optional = false } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    for (const frame of page.frames()) {
      try {
        if ((await frame.locator(selector).count()) > 0) return frame;
      } catch {
        // frame desprendido a mitad de un AJAX; reintentar
      }
    }
    await page.waitForTimeout(300);
  }
  if (optional) return null;
  throw new Error(`No se encontró el elemento esperado: ${selector}`);
}

// El bloque de totales de View My Grades. Solo existe si el ciclo que la
// pantalla abre ya tiene calificaciones.
const GRADE_STATS_SELECTOR = '[id^="DERIVED_SSS_GRD_DESCR1$"]';
// El enlace "cambiar término", que sí está siempre que la pantalla haya
// cargado. Es lo que permite decir "abrió y no hay notas todavía" en vez de
// "no se pudo abrir".
const GRADES_SCREEN_SELECTOR = '[id="DERIVED_SSS_SCT_SSS_TERM_LINK"]';

// Between terms View My Grades opens on a list of terms instead of the grades.
const TERM_CHOICE_SELECTOR = '[id^="TERM_CAR$"]';
const TERM_CONTINUE = 'DERIVED_SSS_SCT_SSR_PB_GO';

/** In the browser: the terms of that list, in its order, with the id of each radio. */
export function extractTermChoices() {
  const choices = [];
  for (const el of document.querySelectorAll('[id]')) {
    const match = el.id.match(/^TERM_CAR\$(\d+)$/);
    if (!match) continue;
    const radio = document.querySelector(`input[type="radio"][id^="SSR_DUMMY_RECV1$sels$${match[1]}$"]`);
    if (radio) choices.push({ term: el.textContent.replace(/\s+/g, ' ').trim(), radio: radio.id });
  }
  return choices;
}

/** The newest term with a published grade: the only one whose totals are final. */
export function latestGradedChoice(choices, courses) {
  const graded = new Set(courses.filter((course) => course.grade).map((course) => course.term));
  return (
    choices
      .filter((choice) => graded.has(choice.term))
      .sort((a, b) => (termSortKey(b.term) ?? '').localeCompare(termSortKey(a.term) ?? ''))[0] ?? null
  );
}

/** Picks the term and presses Continue: it only shows that term, it changes nothing. */
async function chooseTerm(page, courses) {
  const frame = await findFrame(page, TERM_CHOICE_SELECTOR, { timeout: 1000, optional: true });
  const choice = frame && latestGradedChoice(await frame.evaluate(extractTermChoices), courses);
  if (!choice) return false;
  await frame.locator(`[id="${choice.radio}"]`).check();
  await frame.locator(`[id="${TERM_CONTINUE}"]`).click();
  return true;
}

/**
 * Contrasta el índice que calculamos contra el que publica el portal.
 *
 * Es una AUDITORÍA, no la fuente: las notas ya vinieron enteras de Course
 * History. Por eso nunca lanza. Que View My Grades abra en un ciclo recién
 * empezado y no tenga un solo total que mostrar es un estado normal del
 * calendario, no una falla de sincronización, y tratarlo como error dejaba el
 * histórico completo en memoria sin guardar.
 */
async function auditAgainstPortal(page, userId, { courses, summary }) {
  try {
    await page.goto(GRADES_URL, { waitUntil: 'commit' });
    await findFrame(page, `${GRADE_STATS_SELECTOR}, ${TERM_CHOICE_SELECTOR}, ${GRADES_SCREEN_SELECTOR}`, { timeout: 20000, optional: true });
    await chooseTerm(page, courses);
    const frame = await findFrame(page, GRADE_STATS_SELECTOR, { timeout: 12000, optional: true });
    if (!frame) {
      const loaded = await findFrame(page, GRADES_SCREEN_SELECTOR, { timeout: 4000, optional: true });
      return {
        portal: null,
        mismatches: [],
        warning: loaded
          ? 'el portal todavía no publica totales del ciclo que abre View My Grades: el índice no se pudo contrastar'
          : 'no se pudo abrir View My Grades: el índice no se pudo contrastar',
      };
    }
    const portal = parseGradeStats(await frame.evaluate(extractGradeStats));
    saveOfficialTotals(userId, portal.cumulative, portal.termLabel);
    return { portal, mismatches: checkAgainstPortal(summary, portal.cumulative), warning: null };
  } catch (error) {
    return { portal: null, mismatches: [], warning: `el índice no se pudo contrastar con el portal (${error.message})` };
  }
}

// El histórico completo del estudiante. Dos cargas con pesos muy distintos:
// Course History trae las materias con su nota y es la fuente; View My Grades
// trae los totales del portal y solo audita los nuestros. La segunda no puede
// tumbar a la primera — un ciclo recién empezado no tiene totales publicados y
// eso no vuelve viejo el histórico. userId dice de quién es la sesión que
// scrapea: el rastro en sync_log es personal.
export async function fetchGrades(page, { userId }) {
  await page.goto(STUDENT_CENTER_URL, { waitUntil: 'commit' });
  await page.waitForTimeout(7000);

  let frame = await findFrame(page, `[id="${MORE_ACADEMICS_SELECT}"]`);
  await frame.locator(`[id="${MORE_ACADEMICS_SELECT}"]`).selectOption(COURSE_HISTORY_OPTION);
  // El dropdown no navega solo: hay un botón GO al lado.
  await frame.locator('[id^="DERIVED_SSS_SCL_SSS_GO"]').first().click();
  await page.waitForTimeout(9000);

  frame = await findFrame(page, '[id^="CRSE_NAME$"]');
  const raw = await frame.evaluate(extractCourseHistory);
  const courses = parseCourseHistory(raw.rows, { knownSubjects: knownSubjects() });
  const summary = summarizeGrades(courses);

  const { portal, mismatches, warning } = await auditAgainstPortal(page, userId, { courses, summary });

  // El estado es 'ok' porque las notas SE TRAJERON. Un índice que no cuadra es
  // una advertencia que el orquestador emite aparte, no un fallo de sync:
  // marcarlo 'error' congelaba la frescura (lastSync solo cuenta las filas ok),
  // así que la pantalla decía "hace 9 días" justo después de actualizarse bien.
  const notes = [
    mismatches.length ? `el índice no cuadra con el portal — ${mismatches.join('; ')}` : null,
    warning,
  ].filter(Boolean);
  logSync({
    userId,
    kind: 'grades',
    term: null,
    status: 'ok',
    detail: notes.length ? `course history · ${notes.join(' · ')}` : 'course history',
    rows: courses.length,
  });

  return { courses, terms: termSummaries(courses), summary, portal, mismatches, warning };
}

const insertGradeStmt = db.prepare(`
  INSERT INTO grades (user_id, term, course_code, subject, catalog_nbr, title, grade, credits, status, captured_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
`);

// El histórico de UN usuario se reemplaza entero en cada sync: el portal es la
// verdad, y las notas cambian de valor (una materia en curso pasa a calificada)
// en vez de solo agregarse. Un upsert por código tampoco serviría — una materia
// repetida existe dos veces, con términos distintos.
export function saveGrades(userId, courses) {
  db.prepare('DELETE FROM grades WHERE user_id = ?').run(userId);
  for (const c of courses) {
    insertGradeStmt.run(userId, c.term, c.code, c.subject, c.catalogNbr, c.title, c.grade, c.units, c.status);
  }
  return courses;
}

// Nota publicada desde el último sync: antes no había calificación para esa
// materia/término y ahora sí. Un histórico vacío es onboarding, no
// una noticia por materia.
export function diffPublishedGrades(previous, incoming) {
  if (!previous.length) return [];
  const known = new Map(previous.map((course) => [`${course.term ?? ''}\0${course.code}`, course]));
  return incoming.filter((course) => {
    if (!course.grade) return false;
    const old = known.get(`${course.term ?? ''}\0${course.code}`);
    return !old || !old.grade;
  });
}

export function readGrades(userId) {
  return db
    .prepare(
      `SELECT term, course_code AS code, subject, catalog_nbr AS catalogNbr,
              title, grade, credits AS units, status
       FROM grades WHERE user_id = ?`
    )
    .all(userId);
}

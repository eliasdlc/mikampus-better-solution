import { db, logSync } from '../db.js';
import { PageShapeError, toDayKey } from '../shared/panel/finance.ts';
import { evaluationState } from '../shared/panel/procedures.ts';
import { extractFields, openSummaryPage, pageDateOrder } from './account.js';

// The professor evaluation list of MiCampus (MAPA-MICAMPUS.md, "Evaluación
// profesoral"): which courses still ask for one, until when, and which are done.
//
// The ids were read on the real page on 22 Dec 2026, on a list with nothing to
// evaluate: MiCampus then draws one row with every cell blank and still writes
// "Pendiente" on its link, so a row without a course is not an evaluation. A
// filled row and the word for a finished one have not been seen yet; a state
// mikampus does not know is shown as unknown, never as done.
//
// What it never does: it opens the list and reads text. It never follows the
// action of a row (its link carries the student's id in the query), never
// opens the form, never submits nor declines an evaluation: both are
// irreversible. It does not read the link at all, so the route with the
// student's id is never built, stored or logged. It does not read the
// professor's name either: the panel only needs the course.

const BASE = 'https://micampus.pucmm.edu.do/psp/cs92pro/EMPLOYEE/SA/c/';

export const EVALUATIONS_URL = `${BASE}PUC_CUSTOM_CS.PUC_EVAL_DOC_ALU.GBL`;

export const EVALUATION_GRID = 'win0divPUC_EVA_DOC_ALU';

// The state is the text of the row's link, read as text like the rest.
export const EVALUATION_FIELDS = Object.freeze({
  classNbr: 'PUC_EVAL_DOCENT_CLASS_NBR',
  course: 'CRSE_CATALOG_COURSE_TITLE_LONG',
  component: 'CLASS_TBL_VW_SSR_COMPONENT',
  term: 'TERM_VAL_TBL_DESCR',
  opensOn: 'PUC_EVAL_DOCENT_START_DT',
  closesOn: 'PUC_EVAL_DOCENT_END_DT',
  state: 'VINCULO',
});

// "No hay evaluaciones", "No se encontraron", "No matching values".
const EMPTY_GRID = /\bno (hay|tiene|tienes|existen|se encontraron)\b|\bno (evaluations|matching values|records)\b/i;

export function parseEvaluations(raw) {
  const page = 'Evaluación profesoral';
  const all = new Set();
  for (const values of Object.values(raw.rows ?? {})) for (const key of Object.keys(values)) all.add(Number(key));
  const indexes = [...all].sort((a, b) => a - b);

  if (indexes.length === 0) {
    if (raw.container !== null && EMPTY_GRID.test(raw.container)) return { evaluations: [], empty: true };
    throw new PageShapeError(`${page}: la página no tiene la lista esperada ni el mensaje de vacío de MiCampus`, [
      `${EVALUATION_FIELDS.course}$0`,
      `${EVALUATION_FIELDS.state}$0`,
      EVALUATION_GRID,
    ]);
  }

  const missing = [];
  const rows = [];
  for (const index of indexes) {
    const row = Object.fromEntries(Object.keys(EVALUATION_FIELDS).map((name) => [name, raw.rows[name]?.[index] || null]));
    // The cells are there and blank: MiCampus's own way of drawing an empty list.
    const blank = raw.rows.course?.[index] === '' && !row.classNbr && !row.term && !row.closesOn;
    if (blank) continue;
    if (!row.course) missing.push(`${EVALUATION_FIELDS.course}$${index}`);
    rows.push(row);
  }
  if (missing.length) throw new PageShapeError(`${page}: faltan datos en la lista de MiCampus`, missing);

  const dates = rows.flatMap((row) => [row.opensOn, row.closesOn]).filter(Boolean);
  const order = pageDateOrder(dates, raw);
  return {
    empty: rows.length === 0,
    evaluations: rows.map((row) => ({
      classNbr: row.classNbr,
      course: row.course,
      component: row.component,
      term: row.term,
      opensOn: row.opensOn ? toDayKey(row.opensOn, order) : null,
      closesOn: row.closesOn ? toDayKey(row.closesOn, order) : null,
      state: evaluationState(row.state),
      stateText: row.state ?? '',
    })),
  };
}

export async function fetchEvaluations(page, { userId, timeout } = {}) {
  try {
    const frame = await openSummaryPage(page, EVALUATIONS_URL, {
      label: 'Evaluación profesoral',
      ready: [`[id^="${EVALUATION_FIELDS.course}$"]`, `[id^="${EVALUATION_GRID}"]`],
      timeout,
    });
    const parsed = parseEvaluations(await frame.evaluate(extractFields, { fields: EVALUATION_FIELDS, container: EVALUATION_GRID }));
    const pending = parsed.evaluations.filter((e) => e.state === 'pending').length;
    logSync({ userId, kind: 'evaluations', status: 'ok', detail: `${parsed.evaluations.length} evaluación(es), ${pending} pendiente(s)`, rows: parsed.evaluations.length });
    return parsed;
  } catch (err) {
    const detail = err instanceof PageShapeError ? `${err.message} (${err.missing.join(', ')})` : 'la lectura de la evaluación profesoral falló';
    logSync({ userId, kind: 'evaluations', status: 'error', detail, rows: 0 });
    throw err instanceof PageShapeError ? err : new Error('La lectura de la evaluación profesoral en MiCampus falló');
  }
}

const keyOf = (e) => `${e.classNbr ?? ''}|${e.course}|${e.term ?? ''}`;

/**
 * Replaces the list. `done_at` is kept from the last reading: it is when
 * mikampus first saw a pending evaluation done, the only "when" it can know.
 */
export function saveEvaluations(userId, evaluations, now = Date.now()) {
  const previous = new Map(
    db
      .prepare('SELECT class_nbr AS classNbr, course, term, state, done_at AS doneAt FROM professor_evaluations WHERE user_id = ?')
      .all(userId)
      .map((row) => [keyOf(row), row])
  );
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM professor_evaluations WHERE user_id = ?').run(userId);
    const insert = db.prepare(
      `INSERT INTO professor_evaluations
         (user_id, class_nbr, course, component, term, opens_on, closes_on, state, state_text, done_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const e of evaluations) {
      const before = previous.get(keyOf(e));
      let doneAt = null;
      if (e.state === 'done') doneAt = before?.doneAt ?? (before && before.state !== 'done' ? now : null);
      insert.run(userId, e.classNbr, e.course, e.component, e.term, e.opensOn, e.closesOn, e.state, e.stateText, doneAt, now);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function readEvaluations(userId) {
  return db
    .prepare(
      `SELECT class_nbr AS classNbr, course, component, term, opens_on AS opensOn, closes_on AS closesOn,
              state, state_text AS stateText, done_at AS doneAt, read_at AS readAt
       FROM professor_evaluations WHERE user_id = ? ORDER BY closes_on, course`
    )
    .all(userId)
    .map((row) => ({ ...row }));
}

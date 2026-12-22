import { enrollFromCart } from './peoplesoft/enroll.js';
import { dropClass, setUnreviewedDropHandler } from './peoplesoft/dropClass.js';
import { removeFromCart, saveCart, syncCart } from './peoplesoft/cart.js';
import { addExactSectionToCart } from './peoplesoft/classSearch.js';
import { syncCatalogCourse } from './peoplesoft/catalog.js';
import { extractSchedule, syncSchedule } from './peoplesoft/mySchedule.js';
import { enrolledClasses, extractEnrolledRows, scheduleClasses } from './peoplesoft/finalStep.js';
import { CART_URL, CONTENT_FRAME_NAME } from './peoplesoft/constants.js';
import { portalCatalogNbr } from './shared/courseCode.ts';
import { withPage } from './session.js';
import { db, logAction } from './db.js';
import { keepForStudent } from './enrollmentReview.js';
// A cycle on purpose: scheduler.js owns the event feed and re-exports
// runEnrollNow for its callers. Both sides only use the other at call time.
import { emitEvent } from './scheduler.js';

// MiCampus as the reviews of the student use it (src/enrollmentReview.js), and
// nothing else enrolls or drops: scripts/test-enroll-guard.mjs fails if any
// other module reaches these flows. Nothing enrolls by itself (DESIGN.md,
// Inscripción ronda 4).

// `withPage` is a FIFO line: queueing a cart refresh ahead of a submit really
// delays it, and that delay costs seats. The sync orchestrator asks
// enrollmentInFlight() through portalPriorityHold before queueing anything.
let criticalOps = 0;

export function enrollmentInFlight() {
  return criticalOps > 0;
}

async function withEnrollmentPriority(fn) {
  criticalOps += 1;
  try {
    return await fn();
  } finally {
    criticalOps -= 1;
  }
}

// One way: once sealed, this process never reaches MiCampus through here again.
// The demo and the tests seal it; `onCall` lets a test see what tried.
let sealed = process.env.MIKAMPUS_PORTAL_SEALED === '1';
let onSealedCall = () => {};

export function sealEnrollmentPortal(onCall = () => {}) {
  sealed = true;
  onSealedCall = onCall;
}

function onPortal(name, run) {
  return (userId, ...args) => {
    if (sealed || process.env.MIKAMPUS_PORTAL_SEALED === '1') {
      onSealedCall(name, userId);
      return Promise.reject(new Error('MiCampus está desconectado en este proceso: aquí todo es simulado.'));
    }
    return withEnrollmentPriority(() => run(userId, ...args));
  };
}

// A course costs about 20 seconds of the portal, so the seats of a review are
// read until this is spent, the scarcest first. The cart itself already said,
// read now, whether each class has seats.
const SEATS_BUDGET_MS = 45_000;

const lastSeats = db.prepare(
  `SELECT s.class_nbr AS classNbr, p.status, p.seats_open AS open, p.seats_cap AS capacity, p.captured_at AS at
   FROM sections s JOIN courses c ON c.id = s.course_id JOIN seats_snapshot p ON p.section_id = s.id
   WHERE s.term = ? AND c.code = ? AND p.id = (SELECT id FROM seats_snapshot WHERE section_id = s.id ORDER BY captured_at DESC, id DESC LIMIT 1)`
);

/**
 * The seats of a course by class number, only from what was captured since
 * `sinceMs`: a section that this reading did not bring has none, not the ones
 * of another day. Snapshots are dated to the second.
 */
export function seatsSince(termCode, courseCode, sinceMs) {
  const since = Math.floor(sinceMs / 1000) * 1000;
  const seats = {};
  for (const row of lastSeats.all(termCode, courseCode)) {
    const at = `${row.at.replace(' ', 'T')}Z`;
    if (Date.parse(at) < since) continue;
    const full = row.status === 'closed' || row.status === 'waitlist' ? true : row.open === null ? null : row.open <= 0;
    seats[row.classNbr] = { open: row.open, capacity: row.capacity, full, at };
  }
  return seats;
}

async function readSeats(userId, term, codes) {
  const scarce = (code) => Math.min(...lastSeats.all(term.code, code).map((row) => row.open ?? Infinity), Infinity);
  const queue = [...codes].sort((a, b) => scarce(a) - scarce(b));
  const until = Date.now() + SEATS_BUDGET_MS;
  const seats = {};
  for (const courseCode of queue) {
    if (Date.now() > until) break;
    const career = db.prepare('SELECT career FROM courses WHERE code = ?').get(courseCode)?.career ?? 'GRDO';
    const started = Date.now();
    try {
      await withPage(userId, (page) => syncCatalogCourse(page, { term: term.code, career, courseCode, userId }));
    } catch {
      continue; // One course without a reading does not take the others away.
    }
    Object.assign(seats, seatsSince(term.code, courseCode, started));
  }
  return seats;
}

// Puts and takes classes of the cart, which enrolls nothing. A practice leaves
// with its course, so a class that is already gone is not asked for again.
async function arrangeCart(userId, term, { remove, add }) {
  await withPage(
    userId,
    async (page) => {
      let left = null;
      for (const { classNbr, code } of remove) {
        if (left && !left.some((row) => String(row.classNbr) === classNbr)) continue;
        left = (await removeFromCart(page, { classNbr, courseCode: code })).rows;
        saveCart(userId, left);
        logAction({ userId, action: 'remove-from-cart', detail: `${code}, clase ${classNbr}`, response: 'quitada del carrito', ok: true });
      }
      for (const { code, classNbr, practiceNbr } of add) {
        const course = db.prepare('SELECT subject, catalog_nbr AS catalogNbr, career FROM courses WHERE code = ?').get(code);
        const result = await addExactSectionToCart(page, {
          term: term.code,
          career: course?.career ?? 'GRDO',
          courseNumber: portalCatalogNbr(course),
          classNbr,
          relatedClassNbr: practiceNbr,
        });
        const response = result.autoPicked ? `agregada al carrito; MiCampus eligió la práctica: ${result.autoPicked}` : 'agregada al carrito';
        logAction({ userId, action: 'add-to-cart', detail: `${code}, clase ${classNbr}`, response, ok: true });
      }
    },
    { retry: false }
  );
}

/**
 * The classes of a term with their status, read now, and what could not be read
 * (the shape is in src/peoplesoft/finalStep.js). View My Classes may not list a
 * term with nothing enrolled, and then it refuses to answer; the cart page
 * shows the schedule of its own term, so it is the second place to look. When
 * neither says it, this throws: not knowing is not "nothing enrolled".
 */
export async function classesNow(page, { userId, term }) {
  try {
    const { termLabel } = await syncSchedule(page, { userId, targetTerm: term.label });
    // syncSchedule saves the schedule for the app, where a status it does not
    // know reads as enrolled. After a send that is not enough: the page is still
    // open, so its own words are read.
    for (const frame of page.frames()) {
      const raw = await frame.evaluate(extractSchedule).catch(() => null);
      if (raw?.termLabel && raw.termLabel === termLabel) return scheduleClasses(raw);
    }
    throw new Error('MiCampus cerró el horario antes de terminar de leerlo');
  } catch (error) {
    await page.goto(CART_URL, { waitUntil: 'commit' });
    await page.waitForTimeout(5_000);
    const frame = page.frame({ name: CONTENT_FRAME_NAME }) || page.mainFrame();
    const read = enrolledClasses(await frame.evaluate(extractEnrolledRows), term.code);
    if (!read) throw error;
    return read;
  }
}

const readEnrolled = (userId, term) => withPage(userId, (page) => classesNow(page, { userId, term }));

/** MiCampus for createEnrollmentReviews. A send is never retried. */
export const enrollmentPortal = Object.freeze({
  readCart: onPortal('readCart', (userId) => withPage(userId, (page) => syncCart(page, { userId }))),
  readSeats: onPortal('readSeats', readSeats),
  arrangeCart: onPortal('arrangeCart', arrangeCart),
  submit: onPortal('submit', (userId, options) => withPage(userId, (page) => enrollFromCart(page, options), { retry: false })),
  drop: onPortal('drop', (userId, options) => withPage(userId, (page) => dropClass(page, options), { retry: false })),
  readEnrolled: onPortal('readEnrolled', readEnrolled),
});

/**
 * What the write lane of an agent calls. It enrolls nothing: only the student
 * enrolls, from a review of their own. What the agent wanted stays in
 * Inscripción for the student to review or discard, and the answer says so.
 */
export async function runEnrollNow(userId, reason) {
  keepForStudent({ userId, kind: 'enroll' });
  const said =
    'Inscribir solo lo confirma el estudiante, con su revisión de lo que cambia: quedó preparada en mikampus, en Inscripción. No se inscribió nada.';
  logAction({ userId, action: 'enroll', detail: reason, response: said, ok: false });
  emitEvent({ type: 'notice', userId, title: 'Un agente preparó tu inscripción', body: 'Revísala en Inscripción y confírmala tú, o descártala.', key: 'enroll-prepared' });
  return { ok: false, reason: said, results: [] };
}

setUnreviewedDropHandler(({ term, courseCode, classNbr }) => {
  keepForStudent({ kind: 'drop', term, courseCode, classNbr });
  emitEvent({ type: 'notice', title: `Un agente preparó la baja de ${courseCode}`, body: 'Revísala en Inscripción y confírmala tú, o descártala.', key: `drop-prepared:${courseCode}` });
});

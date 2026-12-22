// "Esto cambia en MiCampus": the review the student confirms before an enroll
// or a drop, and what happened after sending it.
//
// The rule of the module: MiCampus is only written with a review made here, the
// exact list, valid 10 minutes and once. Confirming carries the id of the
// review and nothing else, so there is no other list to send. One send at a
// time per student, never an automatic retry, and after a send without an
// answer nothing is accepted until the schedule was read, or until the student
// closes it by hand because the schedule cannot be read.
//
// MiCampus is reached only through `portal`, which the caller passes: the app
// gives the real one (src/enrollments.js), the demo and the tests one in
// memory. This file never imports the real one, so whoever does not pass it
// cannot reach MiCampus (scripts/test-enroll-guard.mjs).
//
// portal:
//   readCart(userId)                              the cart rows, read now
//   readSeats(userId, term, codes)                { [classNbr]: { open, capacity, full, at } }, read now
//   arrangeCart(userId, term, { remove, add })    leaves the cart as the plan; enrolls nothing
//   submit(userId, { expected, termCode, onSend })            src/peoplesoft/enroll.js
//   drop(userId, { term, courseCode, expected, onSend })      src/peoplesoft/dropClass.js
//   readEnrolled(userId, term)                    { classes: [{ classNbr, status }], unread: [label] }, read now;
//                                                 `status` is 'enrolled' or 'waitlisted', and `unread` is what
//                                                 it could not read (src/peoplesoft/finalStep.js)
import crypto from 'node:crypto';
import express from 'express';
import { db, lastSync, logAction } from './db.js';
import { LOCAL_USER_ID } from './users.js';
import { readTerms, termAliases } from './terms.js';
import { readTermEvents } from './termEvents.js';
import { mesaPlan } from './mesa.js';
import * as plans from './plans.js';
import { sectionView } from './panelEnrollment.js';
import { readCatalog } from './peoplesoft/catalog.js';
import { readCart as readSavedCart } from './peoplesoft/cart.js';
import { ACCOUNT_LINKS, readAccount } from './peoplesoft/account.js';
import { CART_URL } from './peoplesoft/constants.js';
import { readClassDropDeadlines } from './peoplesoft/enrollmentDeadlines.js';
import { removeEnrollmentCourse } from './peoplesoft/mySchedule.js';
import { hasPractice, isPractice, lectureSections } from './shared/sections.ts';
import { dropConsequence } from './shared/dropDeadlines.ts';
import { sectionChoices } from './shared/panel/enrollment.ts';
import { DAY, localDayKey, startOfLocalDay, toLocalIso } from './shared/panel/time.ts';

export const REVIEW_MS = 10 * 60_000;
// MiCampus may take a moment to show in the schedule what just entered, so
// nothing is read before this has passed since the click.
const SETTLE_MS = 20_000;
// "It is not there" needs two readings in a row that agree.
const READINGS = 3;
// After this many times without knowing, the student may close it by hand.
const FAILED_READS_TO_CLOSE = 3;
const AGENT_MS = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

function refuse(code, message, status = 409) {
  return Object.assign(new Error(message), { status, code });
}

function parse(json, fallback) {
  try {
    return JSON.parse(json) ?? fallback;
  } catch {
    return fallback;
  }
}

const utcMs = (value) => (value ? Date.parse(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.replace(' ', 'T')}Z`) : null);

// ── The stored review ──────────────────────────────────────────────────────

function digestOf({ userId, kind, term, items }) {
  return crypto.createHash('sha256').update(JSON.stringify([userId, kind, term, items])).digest('hex');
}

const rowById = (id) => db.prepare('SELECT * FROM panel_enrollment_review WHERE id = ?').get(id) ?? null;

/** The send that is out or has no answer yet: while there is one, nothing else is accepted. */
function pendingSend(userId) {
  return (
    db.prepare("SELECT * FROM panel_enrollment_review WHERE user_id = ? AND state IN ('sending','uncertain')").get(userId) ?? null
  );
}

function assertNothingPending(userId) {
  const row = pendingSend(userId);
  if (!row) return;
  if (row.state === 'sending') throw refuse('busy', 'Ya hay un envío en curso a MiCampus. Espera a que conteste.');
  throw refuse('uncertain', 'Todavía no sé si entró lo último que enviaste. Primero leo tu horario; hasta entonces no se envía nada más.');
}

function insertReview({ userId, kind, origin, state, term, items, now, lifeMs }) {
  const id = crypto.randomBytes(16).toString('base64url');
  db.prepare(
    `INSERT INTO panel_enrollment_review (id, user_id, kind, origin, state, term, term_label, items, digest, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, userId, kind, origin, state, term.code, term.label, JSON.stringify(items), digestOf({ userId, kind, term: term.code, items }), now, now + lifeMs);
  return rowById(id);
}

function view(row, now) {
  if (!row) return null;
  const items = parse(row.items, []);
  const results = new Map(parse(row.results, []).map((result) => [result.classNbr, result]));
  return {
    id: row.id,
    kind: row.kind,
    state: row.state === 'open' && now >= row.expires_at ? 'expired' : row.state,
    termLabel: row.term_label,
    items: items.map((item) => {
      const result = results.get(item.classNbr);
      return { ...item, outcome: result?.outcome ?? null, full: result?.full ?? false, message: result?.message || null };
    }),
    expiresInMs: Math.max(0, row.expires_at - now),
    lifeMinutes: REVIEW_MS / 60_000,
    madeAt: toLocalIso(row.created_at),
    sentAt: row.sent_at ? toLocalIso(row.sent_at) : null,
    finishedAt: row.finished_at ? toLocalIso(row.finished_at) : null,
    checkedAt: row.checked_at ? toLocalIso(row.checked_at) : null,
    seen: row.seen_at !== null,
    note: row.note,
  };
}

// ── What is enrolled ───────────────────────────────────────────────────────

function nextTerm(now) {
  const next = readTerms(new Date(now)).next;
  if (!next?.code) throw refuse('no_term', 'Todavía no sé cuál es el próximo ciclo en MiCampus.');
  return { term: next.term, code: next.code, label: next.label, startDate: next.startDate ?? null };
}

function enrolledCourses(userId, terms, status = 'enrolled') {
  return terms.flatMap((term) => {
    const aliases = [...new Set([...termAliases(term.code ?? term.label), term.code, term.label].filter(Boolean))];
    const rows = db
      .prepare(
        `SELECT e.term AS storedTerm, c.id AS courseId, c.code, c.title, COALESCE(e.units, c.credits) AS credits,
                s.id AS sectionId, s.class_nbr AS classNbr, s.section, s.component, s.meetings
         FROM enrollments e JOIN sections s ON s.id = e.section_id JOIN courses c ON c.id = e.course_id
         WHERE e.user_id = ? AND e.status = ? AND e.term IN (${aliases.map(() => '?').join(', ')})
         ORDER BY c.code, s.class_nbr`
      )
      .all(userId, status, ...aliases);
    const byCourse = new Map();
    for (const row of rows) {
      const course = byCourse.get(row.courseId) ?? {
        courseId: row.courseId, code: row.code, title: row.title, credits: row.credits,
        term: { code: term.code, label: term.label }, storedTerm: row.storedTerm, sections: [],
      };
      course.sections.push({ id: row.sectionId, classNbr: row.classNbr, section: row.section, component: row.component, meetings: parse(row.meetings, []) });
      byCourse.set(row.courseId, course);
    }
    return [...byCourse.values()];
  });
}

/**
 * What already entered in the term, by class number and by course: the saved
 * schedule, plus what MiCampus answered "Success" after that schedule was read.
 * None of it is ever sent again. `waiting` is what is on the waiting list: it is
 * not enrolled and counts no credits, and it is not sent again either.
 */
function enteredIn(userId, term) {
  const courses = enrolledCourses(userId, [term]);
  const numbers = new Set(courses.flatMap((course) => course.sections.map((section) => section.classNbr)));
  const waiting = new Map(
    enrolledCourses(userId, [term], 'waitlisted').flatMap(({ code, title, sections }) => sections.map((section) => [section.classNbr, { code, title, section: section.section }]))
  );
  const readAt = Math.max(0, ...termAliases(term.code).map((alias) => utcMs(lastSync('mySchedule', { userId, term: alias })) ?? 0));
  const answered = new Map();
  for (const row of db
    .prepare("SELECT * FROM panel_enrollment_review WHERE user_id = ? AND term = ? AND state IN ('done','reconciled') ORDER BY finished_at")
    .all(userId, term.code)) {
    // A schedule read well after the answer knows better (a drop made in MiCampus).
    if (readAt > row.finished_at + HOUR) continue;
    const items = new Map(parse(row.items, []).map((item) => [item.classNbr, item]));
    for (const result of parse(row.results, [])) {
      const item = items.get(result.classNbr);
      if (row.kind === 'enroll' && result.outcome === 'waitlisted' && item) waiting.set(result.classNbr, { code: item.code, title: item.title, section: item.section });
      if (result.outcome !== 'in') continue;
      if (row.kind === 'enroll') answered.set(result.classNbr, item);
      else {
        answered.delete(result.classNbr);
        numbers.delete(result.classNbr);
        waiting.delete(result.classNbr);
      }
    }
  }
  // The saved schedule says enrolled: it left the waiting list.
  for (const number of numbers) waiting.delete(number);
  for (const number of waiting.keys()) answered.delete(number);
  const known = new Set(courses.map((course) => course.code));
  const extra = new Map();
  for (const [number, item] of answered) {
    numbers.add(number);
    if (!item || known.has(item.code)) continue;
    const course = extra.get(item.code) ?? {
      courseId: null, code: item.code, title: item.title, credits: item.credits, term: { code: term.code, label: term.label }, storedTerm: term.code, sections: [],
    };
    course.sections.push({ id: null, classNbr: number, section: item.section, component: null, meetings: item.meetings });
    extra.set(item.code, course);
  }
  const all = [...courses, ...extra.values()].filter((course) => course.sections.some((section) => numbers.has(section.classNbr)));
  return {
    courses: all,
    numbers,
    codes: new Set(all.map((course) => course.code)),
    waiting,
    waitingCodes: new Set([...waiting.values()].map((course) => course.code)),
    readAt: readAt || null,
  };
}

/** Why a class is not sent again, or null. */
function notAgain(entered, title, { classNbr = null, code = null }) {
  if (entered.numbers.has(classNbr) || entered.codes.has(code)) return `${title} ya está inscrita: no se vuelve a enviar.`;
  if (entered.waiting.has(classNbr) || entered.waitingCodes.has(code)) return `${title} está en lista de espera: no se vuelve a enviar.`;
  return null;
}

/** The same for a course already in the schedule, where the credits are of the course and not of a class. */
const coursePractices = (course) => practiceFlags(course.sections.map(({ component }, index) => ({ component, credits: index === 0 ? 0 : null })));

const LECTURES = ['LEC', 'TEO'];

/**
 * Which classes of one course are its practice, by the component MiCampus gives
 * them. Without a component, the credits say: they belong to the lecture. A
 * course always has one main class, whatever they say.
 */
function practiceFlags(classes) {
  if (classes.length < 2) return classes.map(() => false);
  const hasLecture = classes.some(({ component }) => LECTURES.includes(component));
  const flags = classes.map(({ component, credits }) => {
    if (LECTURES.includes(component)) return false;
    return isPractice({ component }) || credits === null || (component !== null && hasLecture);
  });
  return flags.every(Boolean) ? flags.map((_, index) => index > 0) : flags;
}

// ── The review of an enrollment ────────────────────────────────────────────

/** The classes of the saved plan that are still to enter. */
function wantedClasses(userId, term, entered) {
  const plan = mesaPlan(userId, term.term);
  const wanted = [];
  const noSection = [];
  for (const item of plan?.items ?? []) {
    if (entered.codes.has(item.code) || entered.waitingCodes.has(item.code)) continue;
    if (!item.section?.classNbr) noSection.push({ code: item.code, title: item.title });
    else {
      wanted.push({
        code: item.code,
        title: item.title,
        section: item.section.section ?? null,
        classNbr: String(item.section.classNbr),
        practiceNbr: item.relatedSection?.classNbr ? String(item.relatedSection.classNbr) : null,
      });
    }
  }
  return { wanted, noSection };
}

/**
 * What the cart of MiCampus has against the plan. The practice that MiCampus
 * picked for a course whose practice was not chosen is not a difference: it is
 * shown in the review like any other class.
 */
function cartAgainstPlan(rows, wanted, entered, term) {
  const inCart = new Set(rows.map((row) => String(row.classNbr)));
  const missing = [];
  for (const course of wanted) {
    const absent = [course.classNbr, course.practiceNbr].filter((number) => number && !inCart.has(number));
    if (absent.length) missing.push({ code: course.code, title: course.title, section: course.section, classNbr: course.classNbr });
  }
  const numbers = new Set(wanted.flatMap((course) => [course.classNbr, course.practiceNbr]).filter(Boolean));
  const freePractice = new Set(wanted.filter((course) => !course.practiceNbr && inCart.has(course.classNbr)).map((course) => course.code));
  // Another lecture of the same course is a difference like any other.
  const knownLecture = (row) => {
    const section = db.prepare('SELECT component FROM sections WHERE class_nbr = ? AND term = ?').get(String(row.classNbr), term.code);
    return Boolean(section?.component) && !isPractice(section);
  };
  const extra = rows
    .filter((row) => !numbers.has(String(row.classNbr)) && !(freePractice.has(row.courseCode) && !knownLecture(row)))
    .map((row) => ({
      code: row.courseCode,
      title: row.title,
      section: row.section,
      classNbr: String(row.classNbr),
      entered: entered.numbers.has(String(row.classNbr)),
      waitlisted: entered.waiting.has(String(row.classNbr)),
    }));
  return { missing, extra };
}

function itemOf(row, seats, credits) {
  return {
    classNbr: String(row.classNbr),
    label: row.classLabel,
    name: `${row.title}${row.section ? `, sección ${row.section}` : ''}`,
    code: row.courseCode,
    title: row.title,
    section: row.section,
    credits: row.credits ?? credits ?? null,
    meetings: row.meetings,
    status: row.status,
    seats: seats[String(row.classNbr)] ?? null,
  };
}

/**
 * The practices of the cart, by class number. Two lectures of one course are
 * not a course and its practice: that cart is not reviewed.
 */
function practicesIn(rows, term) {
  const componentOf = db.prepare('SELECT component FROM sections WHERE class_nbr = ? AND term = ?');
  const byCourse = new Map();
  for (const row of rows) byCourse.set(row.courseCode, [...(byCourse.get(row.courseCode) ?? []), row]);
  const practices = new Set();
  for (const own of byCourse.values()) {
    const flags = practiceFlags(own.map((row) => ({ component: componentOf.get(String(row.classNbr), term.code)?.component ?? null, credits: row.credits ?? null })));
    const lectures = own.filter((_, index) => !flags[index]);
    if (lectures.length > 1) {
      const names = lectures.map((row) => row.section ?? row.classNbr).join(' y ');
      throw refuse('two_sections', `Tu carrito tiene más de una sección de ${lectures[0].title} (${names}). Deja solo la que quieres y revisa otra vez.`);
    }
    own.forEach((row, index) => flags[index] && practices.add(String(row.classNbr)));
  }
  return practices;
}

async function readCartRows(userId, portal) {
  const rows = await portal.readCart(userId);
  const unread = rows.find((row) => !row.classNbr || !row.courseCode);
  if (unread) {
    throw refuse('cart_unreadable', `En tu carrito de MiCampus hay una clase que no pude leer ("${unread.classLabel}"). No se envía nada que no te pueda mostrar.`);
  }
  return rows;
}

const making = new Map();

/** One review at a time per student: a second request waits for the same one. */
function once(userId, make) {
  const running = making.get(userId);
  if (running) return running;
  const promise = make().finally(() => making.delete(userId));
  making.set(userId, promise);
  return promise;
}

/**
 * Reads the cart and its seats now and writes the review. The send takes the
 * whole cart, so when the cart is not the plan it makes no review: it answers
 * with the difference, and the student decides to arrange the cart or, with
 * `asCart`, to review the cart as it is.
 */
export function makeEnrollReview(userId, deps, options = {}) {
  return once(userId, () => enrollReview(userId, deps, options));
}

async function enrollReview(userId, { portal, clock, reviewMs = REVIEW_MS }, { asCart = false } = {}) {
  assertNothingPending(userId);
  const term = nextTerm(clock());
  const rows = await readCartRows(userId, portal);
  const entered = enteredIn(userId, term);
  const { wanted, noSection } = wantedClasses(userId, term, entered);
  const { missing, extra } = cartAgainstPlan(rows, wanted, entered, term);
  const repeated = extra.filter((row) => row.entered || row.waitlisted);
  if (rows.length === 0 && wanted.length === 0) {
    throw refuse('empty', entered.courses.length || entered.waiting.size ? 'No queda nada por inscribir de tu plan.' : 'Tu carrito de MiCampus está vacío y tu plan no tiene secciones elegidas.');
  }
  const follows = missing.length === 0 && (wanted.length === 0 || extra.length === 0) && repeated.length === 0;
  if (!follows && !(asCart && rows.length > 0 && repeated.length === 0)) {
    return { review: null, cart: { missing, extra, noSection, rows: rows.length } };
  }

  const seats = await portal.readSeats(userId, term, [...new Set(rows.map((row) => row.courseCode))]).catch(() => ({}));
  assertNothingPending(userId); // reading took a while
  const now = clock();
  const practices = practicesIn(rows, term);
  const creditsOf = db.prepare('SELECT credits FROM courses WHERE code = ?');
  const items = rows.map((row) => {
    // The credits belong to the course: its practice does not count them twice.
    const practice = practices.has(String(row.classNbr));
    const item = itemOf(row, seats, creditsOf.get(row.courseCode)?.credits);
    return { ...item, practice, credits: practice ? null : item.credits };
  });
  db.prepare("UPDATE panel_enrollment_review SET state = 'discarded' WHERE user_id = ? AND kind = 'enroll' AND origin = 'student' AND state = 'open'").run(userId);
  const row = insertReview({ userId, kind: 'enroll', origin: 'student', state: 'open', term, items, now, lifeMs: reviewMs });
  return { review: view(row, now), cart: { missing: [], extra: [], noSection, rows: rows.length } };
}

/**
 * Leaves the cart of MiCampus as the plan, then makes the review. A cart
 * enrolls nothing. `swap` first changes the section of one course of the plan
 * (the one that came back full).
 */
export function arrangeCartAndReview(userId, deps, { swap = null } = {}) {
  return once(userId, async () => {
    const { portal, clock } = deps;
    assertNothingPending(userId);
    const term = nextTerm(clock());
    const entered = enteredIn(userId, term);
    if (swap) swapInPlan(userId, term, entered, swap);
    const { wanted } = wantedClasses(userId, term, entered);
    if (wanted.length === 0) throw refuse('empty', 'Tu plan no tiene secciones elegidas para poner en el carrito.');
    const rows = await readCartRows(userId, portal);
    const { missing, extra } = cartAgainstPlan(rows, wanted, entered, term);
    const changed = new Set([...missing, ...extra].map((item) => item.code));
    const remove = rows.filter((row) => changed.has(row.courseCode)).map((row) => ({ classNbr: String(row.classNbr), code: row.courseCode, title: row.title }));
    const add = wanted.filter((course) => changed.has(course.code));
    if (remove.length || add.length) {
      const detail = [...remove.map((item) => `quitar ${item.code} (${item.classNbr})`), ...add.map((item) => `agregar ${item.code} (${item.classNbr})`)].join(', ');
      try {
        await portal.arrangeCart(userId, term, { remove, add });
      } catch (error) {
        logAction({ userId, action: 'arrange-cart', detail, response: error.message, ok: false });
        throw refuse('cart', `No pude dejar tu carrito como tu plan: ${error.message}`, 502);
      }
    }
    return enrollReview(userId, deps);
  });
}

function swapInPlan(userId, term, entered, { code, sectionId }) {
  const again = notAgain(entered, code, { code });
  if (again) throw refuse('already_in', again);
  const plan = mesaPlan(userId, term.term, { create: true });
  const item = plan.items.find((candidate) => candidate.code === code);
  try {
    if (item) plans.updatePlanItem(userId, plan.id, item.id, { sectionId: Number(sectionId) });
    else {
      const courseId = db.prepare('SELECT id FROM courses WHERE code = ?').get(code)?.id;
      plans.addPlanItem(userId, plan.id, { courseId, sectionId: Number(sectionId) });
    }
  } catch (error) {
    throw refuse('section', error.message, 400);
  }
}

// ── The review of a drop ───────────────────────────────────────────────────

function droppable(userId, now) {
  const { current, next } = readTerms(new Date(now));
  const terms = [next, current].filter((term, index, all) => term && all.findIndex((other) => other?.term === term.term) === index);
  const shape = (term) => ({ term: term.term, code: term.code, label: term.label });
  // In the next term also what MiCampus just answered, before the schedule is read again.
  return terms.flatMap((term) => (term === next && term.code ? enteredIn(userId, shape(term)).courses : enrolledCourses(userId, [shape(term)])));
}

function droppableCourse(userId, classNbr, now) {
  const course = droppable(userId, now).find((candidate) => candidate.sections.some((section) => section.classNbr === String(classNbr)));
  if (!course) throw refuse('not_enrolled', 'Esa clase no está en tu horario de mikampus.', 404);
  return course;
}

/** Everything the page of a drop says about `course`. It reads mikampus only. */
function dropFacts(userId, course, now) {
  const today = localDayKey(now);
  const numbers = new Set(course.sections.map((section) => section.classNbr));
  const deadlines = course.term.code ? readClassDropDeadlines(userId, course.term.code).find((row) => numbers.has(row.classNbr)) ?? null : null;
  const sameTerm = droppable(userId, now).filter((other) => other.term.code === course.term.code);
  const credits = sameTerm.map((other) => other.credits);
  const before = credits.every((value) => Number.isFinite(value)) ? credits.reduce((sum, value) => sum + value, 0) : null;
  const main = course.sections.find((section) => section.id) ?? null;
  return {
    course: { code: course.code, title: course.title, credits: course.credits, termLabel: course.term.label, termCode: course.term.code, sections: course.sections },
    today,
    credits: { before, after: before === null || course.credits === null ? null : before - course.credits },
    seats: main ? sectionView({ ...main, instructor: null }, now).seats.latest : null,
    deadlines: deadlines && { deleteBy: deadlines.deleteBy, retainBy: deadlines.retainBy, penaltyFrom: deadlines.penaltyFrom, readAt: new Date(utcMs(deadlines.updatedAt)).toISOString() },
    level: deadlines ? dropConsequence(deadlines, today).level : 'desconocida',
    alternative: course.term.code ? otherSections(userId, course, sameTerm, now).best : null,
  };
}

/**
 * The review of a drop and the facts it is decided on, from one reading: the
 * page never shows the ones of another moment. What a drop leaves in the record
 * changes at midnight, so the review does not outlive its day.
 */
export function makeDropReview(userId, classNbr, { clock, reviewMs = REVIEW_MS }) {
  assertNothingPending(userId);
  const now = clock();
  const course = droppableCourse(userId, classNbr, now);
  if (!course.term.code) throw refuse('no_term', `MiCampus todavía no me dio el código de ${course.term.label}; sin él no puedo dar de baja en ese ciclo.`);
  const practice = coursePractices(course);
  const main = practice.indexOf(false);
  const items = course.sections.map((section, index) => ({
    classNbr: section.classNbr,
    name: course.title,
    code: course.code,
    title: course.title,
    section: section.section,
    credits: index === main ? course.credits : null,
    practice: practice[index],
    meetings: section.meetings,
    storedTerm: course.storedTerm,
  }));
  db.prepare("UPDATE panel_enrollment_review SET state = 'discarded' WHERE user_id = ? AND kind = 'drop' AND origin = 'student' AND state = 'open'").run(userId);
  const row = insertReview({ userId, kind: 'drop', origin: 'student', state: 'open', term: course.term, items, now, lifeMs: Math.min(reviewMs, startOfLocalDay(now) + DAY - now) });
  return { review: view(row, now), facts: dropFacts(userId, course, now) };
}

// ── Confirming ─────────────────────────────────────────────────────────────

/**
 * Takes the review for this send, once. The state moves in one statement and
 * the unique index allows one send per student, so two confirmations at the
 * same time leave one winner.
 */
function claim(userId, id, kind, now, code) {
  const row = typeof id === 'string' && id ? rowById(id) : null;
  if (!row || row.user_id !== userId || row.kind !== kind || row.origin !== 'student') {
    throw refuse('no_review', 'Esto se confirma desde una revisión tuya. No se envió nada.');
  }
  assertNothingPending(userId);
  if (row.state !== 'open') throw refuse('used', 'Esa revisión ya se usó. Haz otra para confirmar.');
  if (now >= row.expires_at) throw refuse('expired', 'Esa revisión venció. No se envió nada: revisa otra vez.');
  const items = parse(row.items, []);
  if (!items.length || digestOf({ userId, kind, term: row.term, items }) !== row.digest) {
    throw refuse('changed', 'La revisión guardada ya no es la que viste. No se envió nada: revisa otra vez.');
  }
  if (kind === 'enroll') {
    const entered = enteredIn(userId, { code: row.term, label: row.term_label });
    const again = items.map((item) => notAgain(entered, item.title, { classNbr: item.classNbr })).find(Boolean);
    if (again) throw refuse('already_in', `${again} Revisa otra vez.`);
  }
  if (kind === 'drop' && String(code ?? '').trim().toUpperCase() !== items[0].code) {
    throw refuse('code', `Para dar de baja, escribe el código exacto de la materia: ${items[0].code}.`, 400);
  }
  let taken = 0;
  try {
    taken = db.prepare("UPDATE panel_enrollment_review SET state = 'sending' WHERE id = ? AND state = 'open' AND expires_at > ?").run(id, now).changes;
  } catch {
    // The unique index: another send of this student is out.
  }
  if (taken !== 1) throw refuse('busy', 'Ya hay un envío en curso a MiCampus. Espera a que conteste.');
  return { row, items };
}

// Written right before the click. Without this mark there is no click, and it is
// the last look at the clock: getting here takes a while.
function markSent(id, now) {
  const { changes } = db.prepare("UPDATE panel_enrollment_review SET sent_at = ? WHERE id = ? AND state = 'sending' AND expires_at > ?").run(now, id, now);
  if (changes === 1) return;
  const late = now >= (rowById(id)?.expires_at ?? Infinity);
  throw new Error(late ? 'Esa revisión venció antes de llegar a enviar. No se envió nada: revisa otra vez.' : 'Esa revisión ya no está en curso. No se envió nada.');
}

function finish(id, state, { now, results = null, note = null }) {
  // 'uncertain' too: another process may have called it that way while this one waited.
  db.prepare("UPDATE panel_enrollment_review SET state = ?, finished_at = ?, results = ?, note = ? WHERE id = ? AND state IN ('sending','uncertain')").run(
    state, now, results ? JSON.stringify(results) : null, note, id
  );
  return rowById(id);
}

const background = new Set();
function inBackground(promise) {
  const tracked = promise.catch(() => {}).finally(() => background.delete(tracked));
  background.add(tracked);
}
/** Waits for the readings that follow a send. For tests. */
export async function settled() {
  while (background.size) await Promise.all(background);
}

/** For what must not take the outcome of a send with it when it fails: the history, a notice. */
function quietly(what, run) {
  try {
    run();
  } catch (error) {
    console.warn(`[inscripción] ${what} falló: ${error.message}`);
  }
}

/** The sends this process is waiting on. A row in 'sending' that is not here belongs to nobody. */
const inFlight = new Set();

/**
 * Runs one send. `mark` says whether the click went out, without asking the
 * database: `mark.send` writes the mark and only then the click happens. If
 * saving what came back fails, the row does not stay 'sending': with the mark
 * it is unknown and the schedule is read, without it nothing went out.
 */
async function whileSending(row, deps, run) {
  const mark = {
    sent: false,
    send: () => {
      markSent(row.id, deps.clock());
      mark.sent = true;
    },
  };
  inFlight.add(row.id);
  try {
    return await run(mark);
  } catch (error) {
    console.error(`[inscripción] no pude guardar qué pasó con un envío: ${error.message}`);
    inFlight.delete(row.id);
    releaseOrphans(row.user_id, deps);
    return rowById(row.id);
  } finally {
    inFlight.delete(row.id);
  }
}

export async function confirmEnroll(userId, reviewId, deps) {
  const { portal, clock, emit = () => {} } = deps;
  const { row, items } = claim(userId, reviewId, 'enroll', clock());
  const detail = items.map((item) => `${item.code} (${item.classNbr})`).join(', ');
  return whileSending(row, deps, async (mark) => {
    let answer;
    try {
      answer = await portal.submit(userId, { expected: items, termCode: row.term, onSend: mark.send });
    } catch (error) {
      answer = { ok: false, reason: error.message, results: [] };
    }
    // The mark decides, not what came back: it is written before the click.
    if (!mark.sent) {
      const note = answer.reason ?? 'MiCampus no dejó llegar a la confirmación. No se envió nada.';
      const stopped = finish(row.id, 'stopped', { now: clock(), note });
      quietly('el historial', () => logAction({ userId, action: 'enroll', detail, response: note, ok: false }));
      quietly('el aviso', () => emit({ type: 'notice', userId, level: 'error', title: 'No se inscribió nada', body: note, key: `enroll-stopped:${row.id}` }));
      return stopped;
    }
    const results = items.map((item) => answer.results?.find((result) => result.classNbr === item.classNbr) ?? unanswered(item));
    const unknown = results.some((result) => result.outcome === 'unknown');
    const left = finish(row.id, unknown ? 'uncertain' : 'done', { now: clock(), results, note: unknown ? answer.note ?? answer.reason ?? null : null });
    quietly('el historial', () => {
      for (const result of results) {
        logAction({
          userId,
          action: 'enroll',
          detail: result.classLabel ?? result.classNbr,
          response: result.message || 'MiCampus no contestó por esta clase',
          // The waiting list is neither a yes nor a no.
          ok: result.outcome === 'in' ? true : result.outcome === 'out' ? false : null,
        });
      }
    });
    if (unknown) {
      findOut(left, deps);
      return left;
    }
    quietly('lo que dejó un agente', () => retireAgentRows(userId, 'enroll'));
    quietly('el aviso', () =>
      emit({ type: 'enroll-result', userId, reason: 'revisión', results: results.map((result) => ({ classLabel: result.classLabel, success: result.outcome === 'in', message: result.message })) })
    );
    inBackground(lookAgain(left, deps));
    return left;
  });
}

export async function confirmDrop(userId, reviewId, confirmCode, deps) {
  const { portal, clock, emit = () => {} } = deps;
  const { row, items } = claim(userId, reviewId, 'drop', clock(), confirmCode);
  const { code, title, storedTerm } = items[0];
  const detail = `${code} (${row.term})`;
  return whileSending(row, deps, async (mark) => {
    let answer;
    try {
      answer = await portal.drop(userId, { term: row.term, courseCode: code, expected: items, onSend: mark.send });
    } catch (error) {
      answer = { ok: false, outcome: 'unknown', message: error.message };
    }
    if (!mark.sent) {
      const stopped = finish(row.id, 'stopped', { now: clock(), note: answer.message });
      quietly('el historial', () => logAction({ userId, action: 'drop', detail, response: answer.message, ok: false }));
      quietly('el aviso', () => emit({ type: 'notice', userId, level: 'error', title: `No se dio de baja ${code}`, body: answer.message, key: `drop-stopped:${row.id}` }));
      return stopped;
    }
    const outcome = answer.outcome ?? 'unknown';
    const results = items.map((item) => ({ ...unanswered(item), outcome, message: answer.message }));
    const left = finish(row.id, outcome === 'unknown' ? 'uncertain' : 'done', { now: clock(), results, note: outcome === 'unknown' ? answer.message ?? null : null });
    quietly('el historial', () => logAction({ userId, action: 'drop', detail, response: answer.message, ok: outcome === 'unknown' ? null : outcome === 'in' }));
    if (outcome === 'unknown') {
      findOut(left, deps);
      return left;
    }
    if (outcome === 'in') {
      quietly('quitarla del horario', () => removeEnrollmentCourse(userId, storedTerm, code));
      quietly('lo que dejó un agente', () => retireAgentRows(userId, 'drop', code));
      quietly('el aviso', () => emit({ type: 'notice', userId, title: `${title} fue dada de baja`, body: answer.message, key: `drop:${row.id}` }));
    }
    inBackground(lookAgain(left, deps));
    return left;
  });
}

// ── After sending ──────────────────────────────────────────────────────────

const unanswered = (item) => ({ classNbr: item.classNbr, classLabel: item.label ?? item.code, outcome: 'unknown', full: false, message: '' });

/** A send without an answer: the student is told, and the schedule is read. */
function findOut(row, deps) {
  quietly('el aviso', () =>
    deps.emit?.({
      type: 'notice',
      userId: row.user_id,
      level: 'error',
      title: row.kind === 'enroll' ? 'No sé si entraron' : 'No sé si se dio de baja',
      body: 'MiCampus no contestó después de enviar. Leo tu horario para saberlo; no lo envíes otra vez todavía.',
      key: `review-uncertain:${row.id}`,
    })
  );
  inBackground(reconcile(row.user_id, deps));
}

/**
 * The rows in 'sending' that no send of this process is waiting on: the last
 * process died, or the database failed when saving. The mark of the click
 * decides. True when one is left unknown.
 */
function takeOrphans(now, userId = null) {
  const rows = db
    .prepare("SELECT * FROM panel_enrollment_review WHERE state = 'sending' AND (? IS NULL OR user_id = ?)")
    .all(userId, userId)
    .filter((row) => !inFlight.has(row.id));
  for (const row of rows) {
    if (row.sent_at === null) finish(row.id, 'stopped', { now, note: 'mikampus se detuvo antes de enviar. No se envió nada.' });
    else finish(row.id, 'uncertain', { now, results: parse(row.items, []).map(unanswered), note: 'mikampus se detuvo antes de guardar lo que contestó MiCampus.' });
  }
  return rows.filter((row) => row.sent_at !== null).map((row) => rowById(row.id));
}

function releaseOrphans(userId, deps) {
  for (const row of takeOrphans(deps.clock(), userId)) findOut(row, deps);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reading = new Map();

/** The schedule as { status by class number, unread }. A status it does not know is not read. */
async function readSchedule(portal, row) {
  const { classes, unread } = await portal.readEnrolled(row.user_id, { code: row.term, label: row.term_label });
  const status = new Map();
  const lost = [...unread];
  for (const { classNbr, status: word } of classes) {
    if (word === 'enrolled' || word === 'waitlisted') status.set(String(classNbr), word);
    else lost.push(`la clase ${classNbr}`);
  }
  return { status, unread: lost };
}

/**
 * What the schedule says of the reviewed classes, or `reason` when it does not
 * say it. Being there is seen in one reading. Not being there can be a schedule
 * that is late or half read, so it needs two readings in a row that agree and
 * read everything.
 */
async function askSchedule(row, items, { portal, clock, settleMs = SETTLE_MS }) {
  await wait(Math.min(settleMs, Math.max(0, (row.sent_at ?? 0) + settleMs - clock())));
  let last = null;
  for (let turn = 0; turn < READINGS; turn += 1) {
    if (turn) await wait(settleMs / 2);
    let read;
    try {
      read = await readSchedule(portal, row);
    } catch (error) {
      return { reason: `No pude leer tu horario: ${error.message}` };
    }
    const seen = items.map((item) => read.status.get(item.classNbr) ?? null);
    if (row.kind === 'enroll' && seen.every(Boolean)) return { seen };
    if (read.unread.length) return { reason: `No pude leer completo tu horario: ${read.unread.join(', ')}` };
    if (last && last.every((status, index) => status === seen[index])) return { seen };
    last = seen;
  }
  return { reason: 'No pude leer dos veces lo mismo en tu horario: todavía está cambiando' };
}

const SAYS = {
  enrolled: 'Está en tu horario de MiCampus.',
  waitlisted: 'Está en lista de espera en MiCampus: todavía no está inscrita.',
  absent: 'No está en tu horario de MiCampus.',
};

/**
 * Reads the schedule after a send without an answer and writes what it says.
 * It only reads: it never sends again. If the schedule does not say it clearly
 * the send stays unknown, and nothing else is accepted.
 */
export function reconcile(userId, deps) {
  const running = reading.get(userId);
  if (running) return running;
  const promise = (async () => {
    takeOrphans(deps.clock(), userId);
    const row = pendingSend(userId);
    if (!row || row.state !== 'uncertain') return row;
    const items = parse(row.items, []);
    const { seen, reason } = await askSchedule(row, items, deps);
    if (!seen) {
      db.prepare("UPDATE panel_enrollment_review SET note = ?, checked_at = NULL, failed_reads = failed_reads + 1 WHERE id = ? AND state = 'uncertain'").run(reason, row.id);
      return rowById(row.id);
    }
    const now = deps.clock();
    const answered = new Map(parse(row.results, []).map((result) => [result.classNbr, result]));
    const results = items.map((item, index) => {
      const status = seen[index];
      const before = answered.get(item.classNbr);
      let outcome;
      if (row.kind === 'drop') outcome = status ? 'out' : 'in';
      else outcome = status === 'waitlisted' ? 'waitlisted' : status ? 'in' : 'out';
      // Its own words stay when they agree with the schedule.
      const agrees = before?.outcome === outcome;
      return { classNbr: item.classNbr, classLabel: item.label ?? item.code, outcome, full: agrees && Boolean(before.full), message: (agrees && before.message) || SAYS[status ?? 'absent'] };
    });
    const { changes } = db
      .prepare("UPDATE panel_enrollment_review SET state = 'reconciled', finished_at = ?, checked_at = ?, results = ?, note = NULL WHERE id = ? AND state = 'uncertain'")
      .run(now, now, JSON.stringify(results), row.id);
    // The student closed it while this was reading.
    if (changes !== 1) return rowById(row.id);
    if (row.kind === 'drop' && results.every((result) => result.outcome === 'in')) quietly('quitarla del horario', () => removeEnrollmentCourse(userId, items[0].storedTerm, items[0].code));
    const said = results.map((result) => `${result.classLabel}: ${result.message}`).join(' ');
    quietly('el historial', () => logAction({ userId, action: row.kind, detail: 'horario leído después de un envío sin respuesta', response: said, ok: true }));
    quietly('el aviso', () => deps.emit?.({ type: 'notice', userId, level: 'info', title: 'Ya sé qué quedó en MiCampus', body: said, key: `review-reconciled:${row.id}` }));
    return rowById(row.id);
  })().finally(() => reading.delete(userId));
  reading.set(userId, promise);
  return promise;
}

const closable = (row) => row.state === 'uncertain' && row.failed_reads >= FAILED_READS_TO_CLOSE;

/**
 * The student looked in MiCampus and closes a send that mikampus could not find
 * out. It stays unknown, never a yes or a no, and it lets a new review be made.
 * Only the web session of the student gets here (src/mcp/actions.js lists what
 * an agent reaches).
 */
function closeByHand(userId, id, now) {
  const row = rowById(id);
  if (!row || row.user_id !== userId || row.state !== 'uncertain') throw refuse('not_waiting', 'Ese envío ya no está esperando respuesta.');
  if (!closable(row)) throw refuse('not_yet', 'Todavía puedo leerlo yo. Si no lo logro después de varias lecturas, lo cierras tú.');
  const results = parse(row.items, []).map(unanswered);
  const { changes } = db
    .prepare("UPDATE panel_enrollment_review SET state = 'closed', finished_at = ?, results = ?, note = 'Lo cerraste tú después de revisarlo en MiCampus.' WHERE id = ? AND state = 'uncertain'")
    .run(now, JSON.stringify(results), id);
  if (changes !== 1) throw refuse('not_waiting', 'Ese envío ya no está esperando respuesta.');
  quietly('el historial', () => logAction({ userId, action: row.kind, detail: 'envío sin respuesta cerrado a mano por el estudiante', response: 'mikampus no supo qué contestó MiCampus', ok: null }));
}

// After a clear answer: the schedule again, and the seats of what did not
// enter, so another section is offered with a reading of now. Only reading; if
// it fails, the answer of MiCampus stands. The schedule corrects one thing:
// whether what MiCampus took is enrolled or on the waiting list.
async function lookAgain(row, { portal, clock }) {
  const term = { code: row.term, label: row.term_label };
  const items = parse(row.items, []);
  const answers = parse(row.results, []);
  const out = new Set(answers.filter((result) => result.outcome === 'out').map((result) => result.classNbr));
  const codes = [...new Set(items.filter((item) => out.has(item.classNbr)).map((item) => item.code))];
  if (row.kind === 'enroll' && codes.length) await portal.readSeats(row.user_id, term, codes).catch(() => {});
  const { status, unread } = await readSchedule(portal, row);
  const results = answers.map((result) => {
    const now = { enrolled: 'in', waitlisted: 'waitlisted' }[status.get(result.classNbr)];
    if (row.kind !== 'enroll' || !now || result.outcome === 'out' || result.outcome === now) return result;
    return { ...result, outcome: now, message: SAYS[status.get(result.classNbr)] };
  });
  db.prepare('UPDATE panel_enrollment_review SET results = ?, checked_at = ? WHERE id = ?').run(JSON.stringify(results), unread.length ? null : clock(), row.id);
}

/** On start: the sends the last process left halfway, and the ones still without an answer. */
export async function recoverReviews(deps) {
  takeOrphans(deps.clock());
  const rows = db.prepare("SELECT user_id FROM panel_enrollment_review WHERE state = 'uncertain'").all();
  for (const row of rows) await reconcile(row.user_id, deps);
  return rows.length;
}

// ── What an agent prepared ─────────────────────────────────────────────────

/**
 * An agent asked to enroll or drop without a review of the student. Nothing is
 * sent: it is kept so the student finds it in Inscripción. It cannot be
 * confirmed as it is; opening it makes a review of the student's own.
 */
export function keepForStudent({ userId = LOCAL_USER_ID, kind, term = null, courseCode = null, classNbr = null, now = Date.now() }) {
  const next = readTerms(new Date(now)).next;
  let items;
  let where = { code: next?.code ?? '', label: next?.label ?? null };
  if (kind === 'enroll') {
    items = readSavedCart(userId).rows.map((row) => ({ classNbr: String(row.classNbr ?? ''), code: row.courseCode, title: row.title, section: row.section }));
  } else {
    const course = droppable(userId, now).find((candidate) => candidate.code === courseCode || candidate.sections.some((section) => section.classNbr === String(classNbr)));
    where = { code: course?.term.code ?? String(term ?? ''), label: course?.term.label ?? null };
    items = [{ classNbr: course?.sections[0].classNbr ?? String(classNbr ?? ''), code: course?.code ?? courseCode, title: course?.title ?? courseCode, section: course?.sections[0].section ?? null }];
  }
  retireAgentRows(userId, kind, kind === 'drop' ? items[0].code : null);
  return insertReview({ userId, kind, origin: 'agent', state: 'prepared', term: where, items, now, lifeMs: AGENT_MS }).id;
}

function retireAgentRows(userId, kind, code = null) {
  for (const row of db.prepare("SELECT id, items FROM panel_enrollment_review WHERE user_id = ? AND kind = ? AND origin = 'agent' AND state = 'prepared'").all(userId, kind)) {
    if (code && parse(row.items, [])[0]?.code !== code) continue;
    db.prepare("UPDATE panel_enrollment_review SET state = 'discarded' WHERE id = ?").run(row.id);
  }
}

const hasTickets = () => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mcp_action_tickets'").get());

function preparedByAgents(userId, now) {
  const rows = db
    .prepare("SELECT * FROM panel_enrollment_review WHERE user_id = ? AND origin = 'agent' AND state = 'prepared' AND expires_at > ? ORDER BY created_at DESC")
    .all(userId, now)
    .map((row) => ({ id: row.id, kind: row.kind, at: row.created_at, courses: parse(row.items, []).map(({ code, title, classNbr }) => ({ code, title, classNbr })) }));
  // The tickets of the action lane (src/mcp/tickets.js): they wait for a code on
  // the phone, and the route they call needs a review of the student all the same.
  const tickets = !hasTickets()
    ? []
    : db
        .prepare(
          `SELECT id, kind, payload, created_at AS at FROM mcp_action_tickets
           WHERE user_id = ? AND kind IN ('enroll_from_cart','drop_class') AND state IN ('pending','authorized','failed') ORDER BY created_at DESC`
        )
        .all(userId)
        .map((ticket) => {
          const payload = parse(ticket.payload, {});
          const code = payload.courseCode ? String(payload.courseCode) : null;
          const title = code ? db.prepare('SELECT title FROM courses WHERE code = ?').get(code)?.title ?? code : null;
          return {
            id: `ticket:${ticket.id}`,
            kind: ticket.kind === 'drop_class' ? 'drop' : 'enroll',
            at: utcMs(ticket.at),
            courses: code ? [{ code, title, classNbr: payload.classNbr ? String(payload.classNbr) : null }] : [],
          };
        })
        .filter((ticket) => ticket.at > now - AGENT_MS);
  const sent = db.prepare('SELECT MAX(sent_at) AS at FROM panel_enrollment_review WHERE user_id = ? AND kind = ? AND sent_at IS NOT NULL');
  const seen = new Set();
  return [...rows, ...tickets]
    .filter((item) => item.at > (sent.get(userId, item.kind)?.at ?? 0))
    .filter((item) => {
      const key = `${item.kind}:${item.kind === 'drop' ? item.courses[0]?.code : ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((item) => ({ ...item, at: toLocalIso(item.at) }));
}

export function discardReview(userId, id) {
  if (id.startsWith('ticket:')) {
    if (hasTickets()) {
      db.prepare(
        "UPDATE mcp_action_tickets SET state = 'cancelled', resolved_at = datetime('now') WHERE id = ? AND user_id = ? AND kind IN ('enroll_from_cart','drop_class') AND state IN ('pending','authorized','failed')"
      ).run(id.slice(7), userId);
    }
    return;
  }
  db.prepare("UPDATE panel_enrollment_review SET state = 'discarded' WHERE id = ? AND user_id = ? AND state IN ('open','prepared')").run(id, userId);
}

// ── What the pages read ────────────────────────────────────────────────────

/** The other sections of a course, and the one to offer: with seats, without a clash. */
function otherSections(userId, course, taken, now) {
  const offer = readCatalog(course.term.code).courses.find((candidate) => candidate.code === course.code);
  if (!offer) return { best: null, sections: [] };
  const own = new Set(course.sections.map((section) => String(section.classNbr)));
  const sections = lectureSections(offer.sections)
    .filter((section) => !own.has(String(section.classNbr)))
    .map((section) => sectionView(section, now));
  const others = taken
    .filter((other) => other.code !== course.code)
    .map((other) => ({ courseId: other.courseId ?? 0, title: other.title, meetings: other.sections.flatMap((section) => section.meetings) }));
  const choices = sectionChoices({ sections, others, currentSectionId: null });
  const all = sections.map((section, index) => ({ ...section, ...choices[index], practiceNeeded: hasPractice(offer.sections) }));
  const fits = all.filter((section) => section.full === false && section.clashWith.length === 0);
  const best = [...fits].sort((a, b) => (b.seats.latest?.open ?? -1) - (a.seats.latest?.open ?? -1))[0] ?? null;
  return { best, sections: all };
}

export function readReviews(userId, now) {
  const next = readTerms(new Date(now)).next;
  const pending = pendingSend(userId);
  // What was sent last. A review still open belongs to the page that asked for it.
  const lastSent = (kind) =>
    db
      .prepare(
        `SELECT * FROM panel_enrollment_review WHERE user_id = ? AND kind = ? AND origin = 'student'
         AND state IN ('sending','uncertain','done','reconciled','closed')
         ORDER BY (state IN ('sending','uncertain')) DESC, created_at DESC, rowid DESC LIMIT 1`
      )
      .get(userId, kind) ?? null;
  const enroll = lastSent('enroll');
  const review = enroll && (enroll.id === pending?.id || enroll.term === next?.code) ? enroll : null;
  // One that stopped before the click, until the student saw it.
  const stopped =
    db
      .prepare("SELECT * FROM panel_enrollment_review WHERE user_id = ? AND state = 'stopped' AND seen_at IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT 1")
      .get(userId, Math.max(review?.created_at ?? 0, now - AGENT_MS)) ?? null;
  const term = next?.code ? { term: next.term, code: next.code, label: next.label } : null;
  const entered = term ? enteredIn(userId, term) : { courses: [], codes: new Set(), waiting: new Map(), readAt: null };
  const waitlisted = new Map([...entered.waiting.values()].map((course) => [course.code, course]));

  // For what did not enter: the other sections, by course.
  const alternatives = {};
  if (review && ['done', 'reconciled'].includes(review.state) && term) {
    const items = parse(review.items, []);
    const out = new Set(parse(review.results, []).filter((result) => result.outcome === 'out').map((result) => result.classNbr));
    for (const code of new Set(items.filter((item) => out.has(item.classNbr)).map((item) => item.code))) {
      if (entered.codes.has(code)) continue;
      const own = items.filter((item) => item.code === code);
      alternatives[code] = otherSections(userId, { code, term, sections: own }, entered.courses, now);
    }
  }

  const events = term ? readTermEvents(userId, term.code) : [];
  const formalize = events.find((event) => event.event === 'inscripcion-regular' && event.endsOn);
  const account = readAccount(userId);
  const today = localDayKey(now);
  const charge = account?.charges.find((row) => row.term === next?.label && row.dueOn >= today) ?? null;
  const credits = entered.courses.map((course) => course.credits);
  return {
    generatedAt: toLocalIso(now),
    term,
    waiting: pending ? { kind: pending.kind, state: pending.state, reading: reading.has(userId), closable: closable(pending) } : null,
    review: view(review, now),
    drop: view(lastSent('drop'), now),
    stopped: view(stopped, now),
    agents: preparedByAgents(userId, now),
    enrolled: {
      courses: entered.courses.map((course) => {
        const practice = coursePractices(course);
        const { code, title, credits: own, sections, term: at } = course;
        return { code, title, credits: own, termLabel: at.label, sections: sections.map((section, index) => ({ ...section, practice: practice[index] })) };
      }),
      credits: credits.length && credits.every((value) => Number.isFinite(value)) ? credits.reduce((sum, value) => sum + value, 0) : null,
      readAt: entered.readAt ? toLocalIso(entered.readAt) : null,
    },
    /** On the waiting list: not enrolled, no credits, and not sent again. */
    waitlisted: [...waitlisted.values()],
    droppable: droppable(userId, now).map((course) => ({ code: course.code, title: course.title, credits: course.credits, termLabel: course.term.label, classNbr: course.sections[0].classNbr })),
    alternatives,
    finish: {
      classesStart: next?.startDate ?? null,
      formalizeBy: formalize?.endsOn ?? null,
      payment: charge ? { label: charge.description, dueOn: charge.dueOn, cents: charge.cents, currency: charge.currency } : null,
    },
    links: { pay: ACCOUNT_LINKS.pay, enroll: CART_URL },
  };
}

// ── Routes ─────────────────────────────────────────────────────────────────

const answer = (fn) => async (req, res) => {
  try {
    const body = await fn(req);
    res.json(body);
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message, code: error.code ?? 'error' });
  }
};

/**
 * The routes under /api/panel/inscripcion/revision and the two handlers that
 * confirm. `portal` has no default on purpose. `reviewMs` and `settleMs` are
 * for the demo and the tests.
 */
export function createEnrollmentReviews({ portal, clock = () => Date.now(), emit, reviewMs, settleMs }) {
  if (!portal) throw new Error('createEnrollmentReviews needs a portal');
  const deps = { portal, clock, emit, reviewMs, settleMs };
  const router = express.Router();
  const base = '/inscripcion/revision';
  const release = (userId) => quietly('soltar un envío a medias', () => releaseOrphans(userId, deps));
  router.get(base, answer((req) => {
    release(req.userId);
    return readReviews(req.userId, clock());
  }));
  // What the page asks after its confirmation failed on the way: only this says
  // whether that review went out.
  router.get(`${base}/envio/:id`, answer((req) => {
    release(req.userId);
    const row = rowById(req.params.id);
    if (!row || row.user_id !== req.userId || row.origin !== 'student') throw refuse('no_review', 'Esa revisión no existe.', 404);
    return { review: view(row, clock()) };
  }));
  router.post(base, answer((req) => makeEnrollReview(req.userId, deps, { asCart: req.body?.asCart === true })));
  router.post(`${base}/carrito`, answer((req) => {
    const swap = req.body?.swap;
    return arrangeCartAndReview(req.userId, deps, { swap: swap ? { code: String(swap.code), sectionId: Number(swap.sectionId) } : null });
  }));
  router.post(`${base}/leer`, answer(async (req) => {
    await reconcile(req.userId, deps);
    return readReviews(req.userId, clock());
  }));
  router.post(`${base}/:id/cerrar`, answer((req) => {
    closeByHand(req.userId, req.params.id, clock());
    return readReviews(req.userId, clock());
  }));
  router.post(`${base}/baja/:classNbr`, answer((req) => makeDropReview(req.userId, req.params.classNbr, deps)));
  router.post(`${base}/:id/descartar`, answer((req) => {
    discardReview(req.userId, req.params.id);
    return readReviews(req.userId, clock());
  }));
  router.post(`${base}/:id/vista`, answer((req) => {
    db.prepare("UPDATE panel_enrollment_review SET seen_at = ? WHERE id = ? AND user_id = ? AND state IN ('done','reconciled','closed','stopped')").run(clock(), req.params.id, req.userId);
    return readReviews(req.userId, clock());
  }));

  // A stopped send touched nothing, so it is a 409 like any other refusal.
  const confirmed = (row) => {
    if (row.state === 'stopped') throw refuse('stopped', row.note);
    return { review: view(row, clock()) };
  };
  return {
    router,
    recover: () => recoverReviews(deps),
    enroll: answer(async (req) => confirmed(await confirmEnroll(req.userId, req.body?.reviewId, deps))),
    drop: answer(async (req) => confirmed(await confirmDrop(req.userId, req.body?.reviewId, req.body?.confirmCode, deps))),
  };
}

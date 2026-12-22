// Inscripción of the Panel: one answer to "¿cuándo me toca y qué tomo?" and the
// one write it allows, saving the plan in mikampus. It reads SQLite and hands
// the rows to the pure rules of src/shared/panel/enrollment.ts. Nothing here
// reaches MiCampus: it never fills the cart and never enrolls. Saving writes
// only the plan tables (src/plans.js), the same plan the old Inscripción reads.
//
// Mounted under /api/panel in src/server.js, after localRequestGuard and
// authMiddleware, so loopback, Origin, session and CSRF cover every route.
import express from 'express';
import { db } from './db.js';
import { readTerms } from './terms.js';
import { readHolds } from './peoplesoft/holds.js';
import { readEnrollmentWindows } from './peoplesoft/enrollmentWindows.js';
import { readCatalog } from './peoplesoft/catalog.js';
import { ACCOUNT_LINKS, readAccount } from './peoplesoft/account.js';
import { CART_URL } from './peoplesoft/constants.js';
import { isUnverifiedSource } from './syncOrchestrator.js';
import { DEFAULT_MAX_CREDITS, degreePathFor, planForUser, recommendationForTerm } from './recommendations.js';
import { mesaPlan } from './mesa.js';
import * as plans from './plans.js';
import { hasPractice, lectureSections } from './shared/sections.ts';
import { estimateNextTerm } from './shared/panel/finance.ts';
import { DAY, localDayKey, toLocalIso } from './shared/panel/time.ts';
import {
  appointmentOf,
  courseMeetings,
  courseWhy,
  debtReading,
  enrollmentPhase,
  fullReplacement,
  holdsReading,
  lighterPlan,
  planClashes,
  planCredits,
  seatReading,
  sectionChoices,
} from './shared/panel/enrollment.ts';

// How far back the seats log is read: today's reading and yesterday's.
const SEAT_DAYS = 3;

function lastOk(userId, kind) {
  return (
    db
      .prepare("SELECT finished_at AS at FROM sync_log WHERE user_id = ? AND kind = ? AND status = 'ok' ORDER BY id DESC LIMIT 1")
      .get(userId, kind)?.at ?? null
  );
}

function parseMeetings(raw) {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function seatsOf(sectionId, now) {
  const since = new Date(now - SEAT_DAYS * DAY).toISOString().slice(0, 19).replace('T', ' ');
  const rows = db
    .prepare(
      `SELECT status, seats_open AS seatsOpen, seats_cap AS seatsCap, wait_total AS waitTotal, captured_at AS capturedAt
       FROM seats_snapshot WHERE section_id = ? AND captured_at >= ? ORDER BY captured_at, id`
    )
    .all(sectionId, since);
  return seatReading(rows, now);
}

function sectionView(section, now) {
  return {
    id: section.id,
    section: section.section ?? null,
    classNbr: section.classNbr ?? null,
    instructor: section.instructor ?? null,
    meetings: parseMeetings(section.meetings),
    seats: seatsOf(section.id, now),
  };
}

// The standing the reasons are told from: what is in progress now and what of
// the pensum is still to take. Both come out of the degree path, the same
// standing the recommender uses; what is in neither has been passed.
function standingOf(path) {
  const pending = new Set();
  for (const term of path?.terms ?? []) for (const course of term.courses) pending.add(course.code);
  for (const blocked of path?.unscheduled ?? []) pending.add(blocked.code);
  const inProgress = new Set((path?.inProgress ?? []).map((course) => course.code));
  return { pending, inProgress };
}

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

// Credits enrolled this term, one value per course. Null when any course does
// not say its credits: the estimate then says which piece is missing.
function currentCredits(userId, term) {
  if (!term) return null;
  const aliases = [term.code, term.label].filter(Boolean);
  if (!aliases.length) return null;
  const rows = db
    .prepare(
      `SELECT e.course_id AS courseId, MAX(COALESCE(e.units, c.credits)) AS credits
       FROM enrollments e JOIN courses c ON c.id = e.course_id
       WHERE e.user_id = ? AND e.status = 'enrolled' AND e.term IN (${aliases.map(() => '?').join(', ')})
       GROUP BY e.course_id`
    )
    .all(userId, ...aliases);
  if (!rows.length || rows.some((row) => row.credits === null)) return null;
  return rows.reduce((sum, row) => sum + Number(row.credits), 0);
}

function courseIdOf(code) {
  return db.prepare('SELECT id FROM courses WHERE code = ?').get(code)?.id ?? null;
}

function enrolledInTerm(userId, term) {
  if (!term) return [];
  const aliases = [term.code, term.label].filter(Boolean);
  return db
    .prepare(
      `SELECT c.id AS courseId, c.code, c.title, MAX(COALESCE(e.units, c.credits)) AS credits
       FROM enrollments e JOIN courses c ON c.id = e.course_id
       WHERE e.user_id = ? AND e.status = 'enrolled' AND e.term IN (${aliases.map(() => '?').join(', ')})
       GROUP BY c.id ORDER BY c.code`
    )
    .all(userId, ...aliases);
}

/**
 * The proposal and where it came from: the plan saved for the term (accepted,
 * it never moves by itself), else the recommender over the published offer,
 * else the first term of the degree path (courses without sections).
 */
function proposalOf(userId, term, { published, path, rules, readers }) {
  const saved = term ? safe(() => mesaPlan(userId, term.term), null) : null;
  if (saved && saved.items.length > 0) {
    return {
      saved: true,
      planId: saved.id,
      courses: saved.items.map((item) => ({
        courseId: item.courseId,
        code: item.code,
        title: item.title,
        credits: rules?.courses[item.code]?.units ?? item.credits ?? null,
        sectionId: item.section?.id ?? null,
        practiceId: item.relatedSection?.id ?? null,
      })),
    };
  }
  if (published && term) {
    const recommendation = safe(() => readers.recommend(userId, term.term), null);
    if (recommendation?.recommendations?.length) {
      return {
        saved: false,
        planId: saved?.id ?? null,
        courses: recommendation.recommendations.map((course) => ({
          courseId: course.courseId ?? courseIdOf(course.code),
          code: course.code,
          title: course.title,
          credits: course.credits ?? null,
          sectionId: course.section?.id ?? null,
        })),
      };
    }
  }
  const first = path?.available ? path.terms[0] : null;
  return {
    saved: false,
    planId: saved?.id ?? null,
    courses: (first?.courses ?? []).map((course) => ({
      courseId: courseIdOf(course.code),
      code: course.code,
      title: course.title,
      credits: course.credits ?? null,
      sectionId: null,
    })),
  };
}

// What comes from the pensum: its rules, the degree path and the recommender.
// A parameter, like the clock, so a test or the demo can hand an invented
// curriculum (the real ones live in src/shared/pensum/); the app uses these.
export const PENSUM_READERS = Object.freeze({
  rules: (userId) => planForUser(userId),
  path: (userId, startTerm) => degreePathFor(userId, { startTerm }),
  recommend: (userId, term) => recommendationForTerm(userId, term, { maxCredits: DEFAULT_MAX_CREDITS }),
});

export function readEnrollment(userId, now, readers = PENSUM_READERS) {
  const terms = readTerms(new Date(now));
  const next = terms.next ?? null;
  const term = next ? { term: next.term, code: next.code, label: next.label } : null;
  const published = Boolean(next?.hasSections);

  const today = localDayKey(now);
  const windows = readEnrollmentWindows(userId, next?.code ?? null).windows;
  const window = windows.find((w) => String(w.endsAt).slice(0, 10) >= today) ?? windows.at(-1) ?? null;
  const windowsReadAt = lastOk(userId, 'enrollmentWindows');

  const enrolled = enrolledInTerm(userId, next);
  const phase = enrollmentPhase({ window, offerPublished: published, enrolled: enrolled.length > 0, now });

  const rules = safe(() => readers.rules(userId), null);
  const path = safe(() => readers.path(userId, next?.label ?? null), null);
  const standing = standingOf(path);

  const proposal =
    phase === 'enrolled'
      ? {
          saved: true,
          planId: null,
          courses: enrolled.map((course) => ({ ...course, credits: course.credits ?? rules?.courses[course.code]?.units ?? null, sectionId: null })),
        }
      : proposalOf(userId, term, { published, path, rules, readers });

  // The offer of the term, by course: only the lectures are a choice. A practice
  // goes with its lecture: it is chosen in the old builder, and here its hours
  // count, or the screen says it is missing.
  const catalog = published ? safe(() => readCatalog(next.term).courses, []) : [];
  const offered = new Map(catalog.map((course) => [course.id, course]));
  const sectionById = (id) =>
    safe(() => {
      const row = db.prepare('SELECT id, section, class_nbr AS classNbr, instructor, meetings FROM sections WHERE id = ?').get(id);
      return row ? sectionView(row, now) : null;
    }, null);

  const courses = proposal.courses.map(({ practiceId = null, ...course }) => {
    const why = courseWhy(course.code, rules, standing);
    const offer = course.courseId ? offered.get(course.courseId) : null;
    const sections = offer ? lectureSections(offer.sections).map((section) => sectionView(section, now)) : [];
    const chosen = course.sectionId
      ? sections.find((section) => section.id === course.sectionId) ?? sectionById(course.sectionId)
      : null;
    const practiceSection = practiceId ? sectionById(practiceId) : null;
    const practice = { needed: practiceSection !== null || Boolean(offer && hasPractice(offer.sections)), section: practiceSection };
    return { ...course, opens: why.opens, asks: why.asks, whyKnown: why.known, section: chosen, practice, sections };
  });

  const scheduled = courses
    .filter((course) => course.section)
    .map((course) => ({ courseId: course.courseId, title: course.title, meetings: courseMeetings(course) }));
  const withChoices = courses.map((course) => {
    const others = scheduled.filter((other) => other.courseId !== course.courseId);
    const choices = sectionChoices({ sections: course.sections, others, currentSectionId: course.sectionId });
    const replacement = fullReplacement({ sections: course.sections, others, currentSectionId: course.sectionId });
    return {
      ...course,
      sections: course.sections.map((section, index) => ({ ...section, ...choices[index] })),
      replacement: replacement ? { id: replacement.id, section: replacement.section, meetings: replacement.meetings, seats: replacement.seats } : null,
    };
  });

  const credits = planCredits(courses);

  // What else can go in, and what cannot yet with its reason. The pool is the
  // next terms of the degree path; with the offer out, only what is offered.
  const inPlan = new Set(courses.map((course) => course.code));
  const offeredCodes = new Set(catalog.map((course) => course.code));
  const addable = [];
  const blocked = [];
  for (const pathTerm of (path?.terms ?? []).slice(0, 3)) {
    for (const course of pathTerm.courses) {
      if (inPlan.has(course.code)) continue;
      const why = courseWhy(course.code, rules, standing);
      const missing = why.asks.filter((ask) => ask.status === 'falta');
      if (missing.length) {
        blocked.push({ code: course.code, title: course.title, credits: course.credits, reason: 'pide', missing: missing.map((m) => m.title) });
      } else if (!published || offeredCodes.has(course.code)) {
        addable.push({ code: course.code, title: course.title, credits: course.credits, termLabel: pathTerm.label ?? null, opens: why.opens, asks: why.asks });
      } else {
        blocked.push({ code: course.code, title: course.title, credits: course.credits, reason: 'sin_oferta', missing: [] });
      }
    }
  }
  for (const course of path?.unscheduled ?? []) {
    if (inPlan.has(course.code) || blocked.some((b) => b.code === course.code)) continue;
    blocked.push({ code: course.code, title: course.title, credits: null, reason: 'pide', missing: course.missing.map((code) => rules?.courses[code]?.title ?? code) });
  }

  const lighter = lighterPlan(courses.map((course) => ({ code: course.code, title: course.title, credits: course.credits, opens: course.opens.length })));

  const holdsReadAt = lastOk(userId, 'holds');
  const accountAllowed = !isUnverifiedSource('account');
  const account = accountAllowed ? safe(() => readAccount(userId), null) : null;

  const current = terms.current ?? null;
  const estimate = estimateNextTerm({
    charges: account?.charges ?? [],
    payments: account?.payments ?? [],
    currentTerm: current?.label ?? null,
    currentCredits: currentCredits(userId, current),
    nextTerm: next?.label ?? null,
    nextCredits: credits,
  });

  const seatsAt = courses
    .flatMap((course) => [course.section, ...course.sections])
    .map((section) => section?.seats.latest?.at)
    .filter(Boolean)
    .sort()
    .at(-1);

  return {
    generatedAt: toLocalIso(now),
    term,
    phase,
    appointment: appointmentOf(window, now),
    offer: { published },
    sources: {
      appointment: windowsReadAt,
      holds: holdsReadAt,
      account: account?.readAt ?? null,
      seats: seatsAt ?? null,
    },
    blockers: {
      holds: holdsReading({ holds: readHolds(userId), readAt: holdsReadAt }),
      debt: debtReading(account, now),
      // Prerequisites of the proposal still in progress: they have to be passed.
      toPass: [
        ...new Map(
          courses.flatMap((course) => course.asks.filter((ask) => ask.status === 'en_curso').map((ask) => [ask.code, ask]))
        ).values(),
      ],
    },
    proposal: {
      saved: proposal.saved,
      planId: proposal.planId,
      credits,
      courses: withChoices,
      clashes: planClashes(scheduled),
    },
    estimate,
    options: { addable, blocked, lighter },
    links: { cart: CART_URL, pay: ACCOUNT_LINKS.pay },
  };
}

// ── Saving the plan ────────────────────────────────────────────────────────

const SUBJECT = /^([A-Z]+)-?(.+)$/;

// Far from the date a course of the proposal may not be in the local catalog
// yet (MiCampus has not published it): a minimal row from the pensum lets the
// plan hold it, and the catalog sync fills the rest later.
function ensureCourse(code, title) {
  const found = courseIdOf(code);
  if (found) return found;
  const match = SUBJECT.exec(code);
  if (!match || !title) throw new Error(`No conozco la materia ${code}`);
  db.prepare('INSERT OR IGNORE INTO courses (code, subject, catalog_nbr, title) VALUES (?, ?, ?, ?)').run(code, match[1], match[2], title);
  return courseIdOf(code);
}

/**
 * Replaces the plan of the term with the given courses, keeping what did not
 * change (its note, its practice). Writes only mikampus's plan tables.
 */
export function savePlan(userId, now, body, readers = PENSUM_READERS) {
  const next = readTerms(new Date(now)).next;
  if (!next) throw Object.assign(new Error('Todavía no sé cuál es el próximo ciclo'), { status: 409 });
  const items = Array.isArray(body?.courses) ? body.courses : null;
  if (!items) throw Object.assign(new Error('Faltan las materias del plan'), { status: 400 });
  const rules = safe(() => readers.rules(userId), null);
  const wanted = new Map();
  for (const item of items) {
    const code = typeof item?.code === 'string' ? item.code.trim() : '';
    if (!code || wanted.has(code)) throw Object.assign(new Error('El plan repite una materia o trae una vacía'), { status: 400 });
    const sectionId = item.sectionId == null ? null : Number(item.sectionId);
    if (sectionId !== null && !Number.isInteger(sectionId)) throw Object.assign(new Error('Esa sección no es válida'), { status: 400 });
    const title = rules?.courses[code]?.title ?? (typeof item.title === 'string' ? item.title.trim() : null);
    wanted.set(code, { courseId: ensureCourse(code, title), sectionId });
  }

  const plan = mesaPlan(userId, next.term, { create: true });
  for (const item of plan.items) {
    if (!wanted.has(item.code)) plans.removePlanItem(userId, plan.id, item.id);
  }
  const kept = new Map(plan.items.map((item) => [item.code, item]));
  for (const [code, { courseId, sectionId }] of wanted) {
    const item = kept.get(code);
    if (!item) plans.addPlanItem(userId, plan.id, { courseId, sectionId });
    else if ((item.section?.id ?? null) !== sectionId) plans.updatePlanItem(userId, plan.id, item.id, { sectionId });
  }
  return readEnrollment(userId, now, readers);
}

/** `clock` is a parameter so tests set the time; the app uses the real one. */
export function createPanelEnrollmentRouter({ clock = () => Date.now(), readers = PENSUM_READERS } = {}) {
  const router = express.Router();
  router.get('/inscripcion', (req, res) => {
    try {
      res.json(readEnrollment(req.userId, clock(), readers));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  router.put('/inscripcion/plan', (req, res) => {
    try {
      res.json(savePlan(req.userId, clock(), req.body, readers));
    } catch (err) {
      res.status(err.status ?? 400).json({ error: err.message });
    }
  });
  return router;
}

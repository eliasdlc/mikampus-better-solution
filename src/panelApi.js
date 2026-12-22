// The data the Panel screens read: Hoy, Cambios, Notas and the visible cards.
// A thin layer: it reads SQLite, hands the rows to the pure rules in
// src/shared/panel/ and returns their answer. It never reaches MiCampus or the
// PVA, and the only rows it writes are its own (panel_* tables): opening a
// change here never marks anything as read in the PVA.
//
// Mounted under /api in src/server.js, after localRequestGuard and
// authMiddleware, so loopback, Origin, session and CSRF cover every route.
import express from 'express';
import { db, lastSync } from './db.js';
import { readTerms } from './terms.js';
import { latestScheduledTerm } from './peoplesoft/mySchedule.js';
import { readHolds } from './peoplesoft/holds.js';
import { readEnrollmentWindows } from './peoplesoft/enrollmentWindows.js';
import { readSourceFacts } from './sourceFacts.js';
import { SOURCES } from './syncOrchestrator.js';
import { pausedSources } from './readingPrefs.js';
import { assessSources } from './shared/sourceHealth.ts';
import { DAY, dayKeyToMs, localDayKey, toLocalIso } from './shared/panel/time.ts';
import { agendaOf, nextItem, weekOf } from './shared/panel/today.ts';
import { CARD_KEYS, buildBoard, isCardKey } from './shared/panel/cards.ts';
import { asksForAction, courseStanding, gradeReportUrl, mostUrgent } from './shared/panel/standing.ts';
import { HISTORY_DAYS, NEW_FOR_MS, NO_HOLDS, buildChanges, diffSnapshot, isChangeId } from './shared/panel/changes.ts';
import { dineroSummary, dueRows, estimateNextTerm } from './shared/panel/finance.ts';
import { splitCourseTitle } from './shared/pva.ts';
import { buildProcedures, evaluationsSummary } from './shared/panel/procedures.ts';
import { ACCOUNT_LINKS, readAccount } from './peoplesoft/account.js';
import { readEvaluations } from './peoplesoft/evaluations.js';
import { degreePathFor } from './recommendations.js';

const SECOND = 1000;
const fromSeconds = (value) => (value === null || value === undefined ? null : Number(value) * SECOND);

// ── Sources ────────────────────────────────────────────────────────────────

function sourceHealth(userId, now) {
  const facts = readSourceFacts((sql, params) => db.prepare(sql).all(...params), userId);
  return new Map(assessSources(facts, now).map((health) => [health.key, health]));
}

// What the student turned off in Ajustes.
function withPause(source) {
  const paused = pausedSources(SOURCES).get(source.key);
  return paused ? { ...source, paused } : source;
}

function cardSource(health, key) {
  const found = health.get(key);
  if (!found) return null;
  // Turned off in Ajustes: `paused` names the switch, so the card says "sin leer
  // desde" with the way to turn it on, never that the reading failed.
  return withPause({ key, platform: found.platform, status: found.status, lastSuccessAt: found.lastSuccessAt });
}

// The board card of a paused source: state `paused` and the switch, the last
// reading kept in `source.readAt`.
function withPausedCards(board) {
  const paused = pausedSources(SOURCES);
  const mark = (card) => {
    const pause = card.source ? paused.get(card.source.key) : null;
    return pause ? { ...card, state: 'paused', paused: pause } : card;
  };
  return { ...board, soon: board.soon.map(mark), later: board.later.map(mark) };
}

// The PVA repeats the code inside the name ("CSTI-1930-5227 - Redes"). The
// student knows the course by its name, so the code goes.
const courseName = (row) => splitCourseTitle(row.name, row.shortname).name;

function courseLabels(userId) {
  const rows = db
    .prepare('SELECT course_id AS id, COALESCE(displayname, fullname) AS name, shortname FROM pva_course WHERE user_id = ?')
    .all(userId);
  return new Map(rows.map((row) => [row.id, courseName(row)]));
}

// ── Classes ────────────────────────────────────────────────────────────────

// The status is read per section, not per course as readSchedule groups it:
// changing sections leaves the old one "dropped" under the same course, and
// that one is not a class to go to.
function enrolledSections(userId, term) {
  if (!term) return [];
  return db
    .prepare(
      `SELECT s.id, s.component, s.meetings, e.start_date AS startDate, e.end_date AS endDate,
              c.code, c.title
       FROM enrollments e
       JOIN sections s ON s.id = e.section_id
       JOIN courses c ON c.id = e.course_id
       WHERE e.user_id = ? AND e.term = ? AND e.status = 'enrolled'
       ORDER BY c.code, s.class_nbr`
    )
    .all(userId, term)
    .map((row) => {
      let meetings = [];
      try {
        meetings = JSON.parse(row.meetings ?? '[]');
      } catch {
        meetings = [];
      }
      return { ...row, meetings: Array.isArray(meetings) ? meetings : [] };
    });
}

function readClasses(userId, now) {
  const term = readTerms(new Date(now)).current?.term ?? latestScheduledTerm(userId);
  const classes = [];
  const snapshot = [];
  for (const section of enrolledSections(userId, term)) {
    const meetings = section.meetings.filter((meeting) => meeting.start && meeting.end);
    meetings.forEach((meeting, index) => {
      classes.push({
        id: `${section.id}:${index}`,
        courseCode: section.code ?? null,
        title: section.title ?? section.code ?? 'Clase',
        component: section.component ?? null,
        room: meeting.room ?? null,
        days: meeting.days ?? [],
        start: meeting.start,
        end: meeting.end,
        startDate: section.startDate ?? null,
        endDate: section.endDate ?? null,
      });
    });
    const value = meetings
      .map((m) => `${(m.days ?? []).join('')} ${m.start}-${m.end} ${m.room ?? ''}`.trim())
      .sort()
      .join('; ');
    snapshot.push({
      key: `class:${section.id}`,
      kind: 'class',
      value,
      label: [section.title ?? section.code, section.component].filter(Boolean).join(', '),
      courseId: null,
    });
  }
  return { term, classes, snapshot };
}

// When the next term starts, only once every class of this one is over. It is
// what an empty Hoy has to say between terms.
function termAhead(classes, now) {
  const today = localDayKey(now);
  if (classes.some((klass) => !klass.endDate || klass.endDate.slice(0, 10) >= today)) return null;
  const next = readTerms(new Date(now)).next;
  return next?.startDate ? { label: next.label ?? next.term, startsOn: next.startDate.slice(0, 10) } : null;
}

// ── Deadlines ──────────────────────────────────────────────────────────────

// Every calendar event from a week ago on: the week needs what can still be
// rescued, and the snapshot needs dates far ahead to notice one that moved.
function readDeadlines(userId, now, movedSubjects) {
  const labels = courseLabels(userId);
  const rows = db
    .prepare(
      `SELECT e.event_id AS eventId, e.course_id AS courseId, e.cmid, e.modulename AS module, e.eventtype,
              COALESCE(e.activityname, e.name) AS title, e.timesort, e.module_url AS url,
              a.cutoffdate, a.allowsubmissionsfromdate AS opensFrom,
              s.status AS submissionStatus, s.timemodified AS submissionModified
       FROM pva_calendar_event e
       LEFT JOIN pva_assignment a ON a.user_id = e.user_id AND a.cmid = e.cmid
       LEFT JOIN pva_submission s ON s.assignment_id = a.assignment_id AND s.is_latest = 1
       WHERE e.user_id = ? AND e.missing_since IS NULL AND e.timesort >= ?
       ORDER BY e.timesort, e.event_id`
    )
    .all(userId, Math.floor((now - 8 * DAY) / SECOND));

  // A quiz comes as an "open" and a "close" event of the same module.
  const opens = new Map(rows.filter((row) => row.eventtype === 'open').map((row) => [row.cmid, row.timesort]));
  const deadlines = [];
  const snapshot = [];
  for (const row of rows) {
    if (row.eventtype === 'open') continue;
    const status = row.submissionStatus;
    // Only an assignment has a submission state; for anything else it is unknown.
    const submitted = status ? status === 'submitted' : null;
    const key = `deadline:${row.eventId}`;
    const opensAt = opens.get(row.cmid) ?? row.opensFrom ?? null;
    deadlines.push({
      id: `event:${row.eventId}`,
      title: row.title,
      courseLabel: labels.get(row.courseId) ?? null,
      module: row.module ?? null,
      dueAt: fromSeconds(row.timesort),
      cutoffAt: fromSeconds(row.cutoffdate),
      opensAt: fromSeconds(opensAt),
      submitted,
      submittedAt: submitted ? fromSeconds(row.submissionModified) : null,
      url: row.url ?? null,
      dateChanged: movedSubjects.has(key),
    });
    snapshot.push({ key, kind: 'deadline', value: String(row.timesort), label: row.title, courseId: row.courseId });
  }
  return { deadlines, snapshot };
}

function readHoldEntries(userId) {
  const holds = readHolds(userId);
  if (holds.length === 0) return lastSync('holds', { userId }) ? [NO_HOLDS] : [];
  return holds.map((hold) => ({
    key: `hold:${hold.code || hold.title}`,
    kind: 'hold',
    value: `${hold.title} (${hold.severity})`,
    label: hold.title,
    courseId: null,
  }));
}

// ── The snapshot that turns two reads into a change ────────────────────────

const PLATFORM_OF_KIND = { deadline: 'pva', class: 'micampus', hold: 'micampus' };

// Opening Hoy reads, and nearly every read finds the same thing. Writing it
// again made the whole server wait for the disk (17 s on a busy one), so an
// equal read writes nothing, except once a day to renew `read_at`, which the
// monthly clean-up of deadlines looks at.
function sameSnapshot(previous, entries, now) {
  const known = new Map(previous.map((row) => [row.key, row]));
  const same = entries.every((entry) => {
    const row = known.get(entry.key);
    return (
      row !== undefined &&
      row.kind === entry.kind &&
      row.value === entry.value &&
      row.label === entry.label &&
      (row.courseId ?? null) === (entry.courseId ?? null) &&
      now >= row.readAt && now - row.readAt < DAY
    );
  });
  // Classes and holds are replaced whole: one that left is a change.
  const replaced = new Set(entries.map((entry) => entry.kind).filter((kind) => kind !== 'deadline'));
  const count = (rows) => rows.filter((row) => replaced.has(row.kind)).length;
  return same && count(previous) === count(entries);
}

/**
 * Compares this read with the last one and writes what moved. A kind that came
 * back empty keeps its previous snapshot: an empty read is not a change.
 * Deadlines are merged (one that leaves the window is not gone), classes and
 * holds replaced (one that leaves is a change).
 */
export function recordSnapshot(userId, read, now) {
  // Two holds can share a title, and with it their key.
  const entries = [...new Map(read.map((entry) => [entry.key, entry])).values()];
  const previous = db
    .prepare('SELECT subject_key AS key, kind, value, label, course_id AS courseId, read_at AS readAt FROM panel_snapshot WHERE user_id = ?')
    .all(userId);
  if (sameSnapshot(previous, entries, now)) return [];
  const changes = diffSnapshot(previous, entries);
  const kinds = new Set(entries.map((entry) => entry.kind));

  db.exec('BEGIN');
  try {
    const insertChange = db.prepare(
      `INSERT INTO panel_change (user_id, kind, platform, subject_key, label, course_id, before_value, after_value, detected_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const change of changes) {
      const kind = change.subjectKey.split(':')[0];
      insertChange.run(userId, change.kind, PLATFORM_OF_KIND[kind], change.subjectKey, change.label, change.courseId, change.before, change.after, now);
    }
    for (const kind of kinds) {
      if (kind !== 'deadline') db.prepare('DELETE FROM panel_snapshot WHERE user_id = ? AND kind = ?').run(userId, kind);
    }
    const upsert = db.prepare(
      `INSERT INTO panel_snapshot (user_id, subject_key, kind, value, label, course_id, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, subject_key) DO UPDATE SET value = excluded.value, label = excluded.label,
         course_id = excluded.course_id, read_at = excluded.read_at`
    );
    for (const entry of entries) upsert.run(userId, entry.key, entry.kind, entry.value, entry.label, entry.courseId, now);
    // A deadline not seen for a month will not move back into view.
    db.prepare("DELETE FROM panel_snapshot WHERE user_id = ? AND kind = 'deadline' AND read_at < ?").run(userId, now - 30 * DAY);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return changes;
}

function movedSubjects(userId, now) {
  const rows = db
    .prepare("SELECT subject_key AS key FROM panel_change WHERE user_id = ? AND kind = 'date_moved' AND detected_at > ?")
    .all(userId, now - HISTORY_DAYS * DAY);
  return new Set(rows.map((row) => row.key));
}

function readAll(userId, now) {
  const classes = readClasses(userId, now);
  const holds = readHoldEntries(userId);
  const first = readDeadlines(userId, now, new Set());
  try {
    recordSnapshot(userId, [...first.snapshot, ...classes.snapshot, ...holds], now);
  } catch (err) {
    // Another process holds the database: this read still answers, and the next
    // one finds the same difference.
    if (!/database is locked/.test(err.message)) throw err;
  }
  // Read again so a date that moved in this very read is already marked.
  const { deadlines } = readDeadlines(userId, now, movedSubjects(userId, now));
  return { ...classes, deadlines };
}

// ── Notas ──────────────────────────────────────────────────────────────────

const stripHtml = (html) =>
  String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim() || null;

function newGradeItems(userId, now) {
  const rows = db
    .prepare(
      `SELECT c.item_id AS itemId FROM pva_grade_change c
       JOIN pva_grade_item i ON i.item_id = c.item_id
       LEFT JOIN panel_change_seen seen ON seen.user_id = i.user_id AND seen.change_key = 'grade:' || c.change_id
       WHERE i.user_id = ? AND c.kind IN ('published','regraded','unhidden') AND c.detected_at > ? AND seen.change_key IS NULL`
    )
    .all(userId, Math.floor((now - NEW_FOR_MS) / SECOND));
  return new Set(rows.map((row) => row.itemId));
}

function readCourses(userId) {
  return db
    .prepare(
      `SELECT course_id AS courseId, COALESCE(displayname, fullname) AS name, shortname, enddate AS endsAt
       FROM pva_course WHERE user_id = ? AND hidden = 0 AND missing_since IS NULL`
    )
    .all(userId)
    .map((row) => ({ ...row, name: courseName(row) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function courseItems(userId, courseId) {
  return db
    .prepare(
      `SELECT i.item_id AS id, i.itemname AS name, i.itemtype, i.grademin, i.grademax, i.scaleid,
              i.is_gradable AS gradable, i.sort_index AS sortIndex,
              v.graderaw AS raw, v.gradedategraded AS gradedAt, v.is_hidden AS hidden, v.feedback_html AS feedback,
              a.duedate AS dueAt
       FROM pva_grade_item i
       LEFT JOIN pva_grade_value v ON v.item_id = i.item_id
       LEFT JOIN pva_assignment a ON a.user_id = i.user_id AND a.cmid = i.cmid
       WHERE i.user_id = ? AND i.course_id = ?
       ORDER BY i.sort_index`
    )
    .all(userId, courseId)
    .map((row) => ({
      id: row.id,
      name: row.name,
      itemtype: row.itemtype,
      grademin: Number(row.grademin),
      grademax: Number(row.grademax),
      scaleid: row.scaleid ?? null,
      gradable: row.gradable === 1,
      hidden: row.hidden === 1,
      raw: row.raw ?? null,
      gradedAt: fromSeconds(row.gradedAt),
      dueAt: fromSeconds(row.dueAt),
      feedback: stripHtml(row.feedback),
    }));
}

// The PVA leaves a course of an earlier term in the list for months. It stays,
// since the professor may still grade it, but two weeks after its end date it
// no longer competes with what the student is taking.
const ENDED_AFTER_MS = 14 * 24 * 60 * 60 * SECOND;

function courseSummary(course, items, now) {
  return {
    courseId: course.courseId,
    name: course.name,
    shortname: course.shortname,
    ended: course.endsAt != null && fromSeconds(course.endsAt) + ENDED_AFTER_MS < now,
    standing: courseStanding(items),
  };
}

function courseDetail(userId, course, now) {
  const items = courseItems(userId, course.courseId);
  const fresh = newGradeItems(userId, now);
  const counted = items.filter((item) => (item.itemtype === 'mod' || item.itemtype === 'manual') && item.gradable);
  const graded = counted
    .filter((item) => item.raw !== null && !item.hidden)
    .map((item) => ({
      id: item.id,
      name: item.name,
      gradedAt: item.gradedAt === null ? null : toLocalIso(item.gradedAt),
      earned: item.raw,
      max: item.grademax,
      feedback: item.feedback,
      isNew: fresh.has(item.id),
    }));
  const pending = counted
    .filter((item) => item.raw === null || item.hidden)
    .map((item) => ({ id: item.id, name: item.name, dueAt: item.dueAt === null ? null : toLocalIso(item.dueAt), max: item.grademax }));
  return { ...courseSummary(course, items, now), graded, pending };
}

// ── Dinero and Trámites ────────────────────────────────────────────────────

// Credits enrolled this term, one value per course: a lab section is not a
// second course. Null when any course does not say its credits.
export function enrolledCredits(userId, term) {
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

// Between terms the enrollment that matters is already done: the next term and
// its credits. Null when the student is not enrolled in it (or it is unknown).
function enrolledNext(userId, now) {
  const next = readTerms(new Date(now)).next;
  if (!next) return null;
  const count = db
    .prepare(
      `SELECT COUNT(DISTINCT course_id) AS n FROM enrollments
       WHERE user_id = ? AND status = 'enrolled' AND term IN (?, ?)`
    )
    .get(userId, next.code ?? '', next.label ?? '').n;
  return count > 0 ? { term: next.label, courses: count, credits: enrolledCredits(userId, next) } : null;
}

// The next term of the curriculum: the first term of the degree path.
function nextTermCredits(userId, label) {
  try {
    const path = degreePathFor(userId, { startTerm: label });
    const first = path.available ? path.terms[0] : null;
    return first && first.credits > 0 ? { label: first.label ?? label, credits: first.credits } : null;
  } catch {
    return null;
  }
}

function accountView(userId, now, health) {
  const source = cardSource(health, 'account');
  const account = readAccount(userId);
  return account ? { source, account } : { source, reason: 'sin_lectura', account: null };
}

function dineroCard(userId, now, health) {
  const view = accountView(userId, now, health);
  if (!view.account) {
    return {
      key: 'dinero',
      source: view.source,
      dueAt: null,
      payment: false,
      summary: { owed: null, currency: null, next: null, reason: view.reason },
    };
  }
  const summary = dineroSummary(view.account.charges);
  return {
    key: 'dinero',
    source: view.source,
    dueAt: summary.next ? Date.parse(summary.next.dueAt) : null,
    payment: Boolean(summary.owed && summary.owed > 0),
    summary,
  };
}

function evaluationsView(userId, health) {
  const source = cardSource(health, 'evaluations');
  // An empty list is only "none" after a reading that worked.
  if (!source.lastSuccessAt) return { source, reason: 'sin_lectura', evaluations: null };
  return { source, evaluations: readEvaluations(userId) };
}

function dineroPage(userId, now) {
  const health = sourceHealth(userId, now);
  const view = accountView(userId, now, health);
  const base = { generatedAt: toLocalIso(now), source: view.source, links: ACCOUNT_LINKS };
  if (!view.account) {
    return {
      ...base,
      reason: view.reason,
      owed: null,
      balance: null,
      due: [],
      history: [],
      nextTerm: null,
    };
  }
  const { account } = view;
  const summary = dineroSummary(account.charges);
  const terms = readTerms(new Date(now));
  const current = terms.current ?? null;
  const nextLabel = terms.next?.label ?? null;
  const next = nextLabel ? nextTermCredits(userId, nextLabel) : null;
  return {
    ...base,
    owed: summary.owed === null ? null : { cents: summary.owed, currency: summary.currency },
    ...(summary.reason ? { reason: summary.reason } : {}),
    // "Nothing due" is said only when MiCampus said it.
    nothingDue: account.charges.length === 0 && account.chargesEmpty,
    balance: account.balance,
    due: dueRows(account.charges, now),
    history: account.payments.map((payment) => ({
      postedOn: payment.postedOn,
      label: payment.description,
      cents: payment.cents,
      currency: payment.currency,
    })),
    nextTerm: estimateNextTerm({
      charges: account.charges,
      payments: account.payments,
      currentTerm: current?.label ?? null,
      currentCredits: enrolledCredits(userId, current),
      nextTerm: next?.label ?? nextLabel,
      nextCredits: next?.credits ?? null,
    }),
  };
}

function tramitesPage(userId, now) {
  const health = sourceHealth(userId, now);
  const view = evaluationsView(userId, health);
  const holds = readHolds(userId);
  const { pending, done } = buildProcedures({ holds, evaluations: view.evaluations }, now);
  return {
    generatedAt: toLocalIso(now),
    sources: { holds: cardSource(health, 'holds'), evaluations: view.source },
    evaluations: view.evaluations
      ? { known: true }
      : { known: false, reason: view.reason },
    pending,
    done,
  };
}

// ── Cards ──────────────────────────────────────────────────────────────────

function hiddenCards(userId) {
  const rows = db.prepare('SELECT card_key AS key FROM panel_card_pref WHERE user_id = ? AND hidden = 1').all(userId);
  return new Set(rows.map((row) => row.key));
}

function boardInputs(userId, now, health) {
  const holds = readHolds(userId);
  const blocking = holds.filter((hold) => hold.severity === 'blocking').length;
  const unknownHolds = holds.filter((hold) => hold.severity === 'unknown').length;

  const today = localDayKey(now);
  const window = readEnrollmentWindows(userId).windows.find((w) => String(w.endsAt).slice(0, 10) >= today) ?? null;
  const windowStart = window ? (window.precision === 'date' ? dayKeyToMs(window.startsAt) : Date.parse(window.startsAt)) : null;

  const courses = readCourses(userId)
    .map((course) => courseSummary(course, courseItems(userId, course.courseId), now))
    .filter((course) => !course.ended);
  const worst = mostUrgent(courses);

  const evaluations = evaluationsView(userId, health);
  const evaluationCard = evaluations.evaluations ? evaluationsSummary(evaluations.evaluations) : null;
  const evaluationsDue = evaluationCard?.pending ? Date.parse(evaluationCard.dueAt ?? '') : NaN;

  return [
    // Without a reading the card says so and never shows an amount.
    dineroCard(userId, now, health),
    {
      key: 'inscripcion',
      source: cardSource(health, 'enrollmentWindows'),
      dueAt: Number.isFinite(windowStart) ? windowStart : null,
      summary: {
        window: window ? { termCode: window.termCode, startsAt: window.startsAt, endsAt: window.endsAt, precision: window.precision } : null,
        blockingHolds: blocking,
        unknownHolds,
        enrolled: enrolledNext(userId, now),
      },
    },
    {
      key: 'tramites',
      source: cardSource(health, 'holds'),
      dueAt: Number.isFinite(evaluationsDue) ? evaluationsDue : null,
      urgent: holds.length > 0,
      summary: {
        holds: holds.map((hold) => ({
          title: hold.title,
          // 'unknown' is "the portal did not say", not "it does not block".
          blocksEnrollment: hold.severity === 'blocking' ? true : hold.severity === 'info' ? false : null,
          link: hold.link ?? null,
        })),
        // null while the evaluation has no reading (or is not switched on).
        evaluations: evaluationCard,
        ...(evaluations.evaluations ? {} : { evaluationsReason: evaluations.reason }),
      },
    },
    {
      key: 'notas',
      source: cardSource(health, 'pvaGrades'),
      dueAt: null,
      urgent: worst ? asksForAction(worst.standing.verdict) : false,
      summary: {
        courses: courses.length,
        worst: worst ? { courseId: worst.courseId, name: worst.name, standing: worst.standing } : null,
      },
    },
  ];
}

// ── Cambios ────────────────────────────────────────────────────────────────

function changeRows(userId, now) {
  const since = now - HISTORY_DAYS * DAY;
  const labels = courseLabels(userId);
  const seen = new Map(
    db
      .prepare('SELECT change_key AS key, seen_at AS seenAt FROM panel_change_seen WHERE user_id = ?')
      .all(userId)
      .map((row) => [row.key, row.seenAt])
  );
  const rows = [];
  const push = (row) => rows.push({ ...row, courseLabel: labels.get(row.courseId) ?? null, seenAt: seen.get(row.id) ?? null });

  const gradeKind = { published: 'grade_new', unhidden: 'grade_new', regraded: 'grade_changed' };
  for (const row of db
    .prepare(
      `SELECT c.change_id AS changeId, c.kind, c.old_raw_src AS before, c.new_raw_src AS after, c.detected_at AS detectedAt,
              i.itemname AS name, i.course_id AS courseId, i.item_id AS itemId
       FROM pva_grade_change c JOIN pva_grade_item i ON i.item_id = c.item_id
       WHERE i.user_id = ? AND c.kind IN ('published','regraded','unhidden') AND c.detected_at > ?`
    )
    .all(userId, Math.floor(since / SECOND))) {
    push({
      id: `grade:${row.changeId}`,
      kind: gradeKind[row.kind],
      title: row.name ?? 'Nota',
      courseId: row.courseId,
      platform: 'pva',
      subjectKey: `gradeitem:${row.itemId}`,
      before: row.before ?? null,
      after: row.after ?? null,
      detectedAt: fromSeconds(row.detectedAt),
    });
  }

  const alertKind = { tarea_nueva: 'assignment_new', anuncio: 'announcement' };
  for (const row of db
    .prepare(
      `SELECT alert_id AS alertId, kind, subject_key AS subjectKey, course_id AS courseId, title, occurred_at AS occurredAt
       FROM pva_alert WHERE user_id = ? AND kind IN ('tarea_nueva','anuncio') AND occurred_at > ?`
    )
    .all(userId, Math.floor(since / SECOND))) {
    push({
      id: `alert:${row.alertId}`,
      kind: alertKind[row.kind],
      title: row.title,
      courseId: row.courseId ?? null,
      platform: 'pva',
      subjectKey: row.subjectKey,
      before: null,
      after: null,
      detectedAt: fromSeconds(row.occurredAt),
    });
  }

  for (const row of db
    .prepare(
      `SELECT change_id AS changeId, kind, platform, subject_key AS subjectKey, label, course_id AS courseId,
              before_value AS before, after_value AS after, detected_at AS detectedAt
       FROM panel_change WHERE user_id = ? AND detected_at > ?`
    )
    .all(userId, since)) {
    push({
      id: `panel:${row.changeId}`,
      kind: row.kind,
      title: row.label,
      courseId: row.courseId ?? null,
      platform: row.platform,
      subjectKey: row.subjectKey,
      before: row.before,
      after: row.after,
      detectedAt: row.detectedAt,
    });
  }
  return rows;
}

function changeExists(userId, id) {
  const [source, raw] = id.split(':');
  const key = Number(raw);
  const sql = {
    grade: 'SELECT 1 FROM pva_grade_change c JOIN pva_grade_item i ON i.item_id = c.item_id WHERE i.user_id = ? AND c.change_id = ?',
    alert: 'SELECT 1 FROM pva_alert WHERE user_id = ? AND alert_id = ?',
    panel: 'SELECT 1 FROM panel_change WHERE user_id = ? AND change_id = ?',
  }[source];
  return Boolean(sql && db.prepare(sql).get(userId, key));
}

// ── Router ─────────────────────────────────────────────────────────────────

function readCardPrefs(userId) {
  const hidden = hiddenCards(userId);
  return { cards: CARD_KEYS.map((key) => ({ key, visible: !hidden.has(key) })) };
}

/** `clock` is a parameter so tests set the time; the app uses the real one. */
export function createPanelRouter({ clock = () => Date.now() } = {}) {
  const router = express.Router();
  const handle = (fn) => (req, res) => {
    try {
      fn(req, res);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  };

  router.get(
    '/hoy',
    handle((req, res) => {
      const now = clock();
      const health = sourceHealth(req.userId, now);
      const { term, classes, deadlines } = readAll(req.userId, now);
      // The week carries the next payment and the pending evaluation only when
      // a reading of each exists (weekOf decides where they land).
      const account = accountView(req.userId, now, health);
      // The next charge still ahead: an overdue one is not "this week".
      const today = localDayKey(now);
      const firstCharge = account.account ? dueRows(account.account.charges, now).find((row) => row.dueOn >= today) : null;
      const evaluationsRead = evaluationsView(req.userId, health);
      const weekExtras = {
        payment: firstCharge ? { label: firstCharge.label, dueOn: firstCharge.dueOn, cents: firstCharge.cents, currency: firstCharge.currency } : null,
        evaluations: evaluationsRead.evaluations ? evaluationsSummary(evaluationsRead.evaluations) : null,
      };
      res.json({
        generatedAt: toLocalIso(now),
        today: localDayKey(now),
        term,
        next: nextItem(classes, deadlines, now),
        termAhead: termAhead(classes, now),
        agenda: agendaOf(classes, deadlines, now),
        week: weekOf(deadlines, now, weekExtras),
        board: withPausedCards(buildBoard(boardInputs(req.userId, now, health), hiddenCards(req.userId), now)),
        sources: {
          schedule: cardSource(health, 'mySchedule'),
          deadlines: cardSource(health, 'pvaCalendar'),
          submissions: cardSource(health, 'pvaSubmissions'),
        },
      });
    })
  );

  router.get(
    '/cambios',
    handle((req, res) => {
      const now = clock();
      readAll(req.userId, now);
      res.json({ generatedAt: toLocalIso(now), ...buildChanges(changeRows(req.userId, now), now) });
    })
  );

  router.post(
    '/cambios/:id/visto',
    handle((req, res) => {
      const { id } = req.params;
      if (!isChangeId(id)) return res.status(400).json({ error: 'Ese cambio no existe' });
      if (!changeExists(req.userId, id)) return res.status(404).json({ error: 'Ese cambio no existe' });
      const now = clock();
      db.prepare('INSERT OR IGNORE INTO panel_change_seen (user_id, change_key, seen_at) VALUES (?, ?, ?)').run(req.userId, id, now);
      const row = db.prepare('SELECT seen_at AS seenAt FROM panel_change_seen WHERE user_id = ? AND change_key = ?').get(req.userId, id);
      res.json({ id, seenAt: toLocalIso(row.seenAt) });
    })
  );

  router.get(
    '/notas',
    handle((req, res) => {
      const now = clock();
      const health = sourceHealth(req.userId, now);
      const fresh = newGradeItems(req.userId, now);
      const courses = readCourses(req.userId).map((course) => {
        const items = courseItems(req.userId, course.courseId);
        return { ...courseSummary(course, items, now), hasNewGrade: items.some((item) => fresh.has(item.id)) };
      });
      const current = readTerms(new Date(now)).current;
      res.json({
        generatedAt: toLocalIso(now),
        source: cardSource(health, 'pvaGrades'),
        term: current ? { label: current.label, startDate: current.startDate } : null,
        courses,
      });
    })
  );

  router.get(
    '/notas/:courseId',
    handle((req, res) => {
      const courseId = Number(req.params.courseId);
      const course = Number.isInteger(courseId) ? readCourses(req.userId).find((c) => c.courseId === courseId) : null;
      if (!course) return res.status(404).json({ error: 'Esa materia no está en la PVA' });
      const now = clock();
      res.json({
        generatedAt: toLocalIso(now),
        source: cardSource(sourceHealth(req.userId, now), 'pvaGrades'),
        reportUrl: gradeReportUrl(db.prepare('SELECT siteurl FROM pva_identity WHERE user_id = ?').get(req.userId)?.siteurl, course.courseId),
        ...courseDetail(req.userId, course, now),
      });
    })
  );

  router.get(
    '/dinero',
    handle((req, res) => res.json(dineroPage(req.userId, clock())))
  );

  router.get(
    '/tramites',
    handle((req, res) => res.json(tramitesPage(req.userId, clock())))
  );

  router.get(
    '/tarjetas',
    handle((req, res) => res.json(readCardPrefs(req.userId)))
  );

  router.put(
    '/tarjetas',
    handle((req, res) => {
      const visible = req.body?.visible;
      if (!visible || typeof visible !== 'object' || Array.isArray(visible)) {
        return res.status(400).json({ error: 'Falta qué tarjetas se ven' });
      }
      const entries = Object.entries(visible);
      if (entries.length === 0 || entries.some(([key, value]) => !isCardKey(key) || typeof value !== 'boolean')) {
        return res.status(400).json({ error: `Solo se eligen estas tarjetas: ${CARD_KEYS.join(', ')}` });
      }
      const now = clock();
      const upsert = db.prepare(
        `INSERT INTO panel_card_pref (user_id, card_key, hidden, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, card_key) DO UPDATE SET hidden = excluded.hidden, updated_at = excluded.updated_at`
      );
      for (const [key, value] of entries) upsert.run(req.userId, key, value ? 0 : 1, now);
      res.json(readCardPrefs(req.userId));
    })
  );

  return router;
}

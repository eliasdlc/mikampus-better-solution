// The rules of Inscripción ("¿cuándo me toca y qué tomo?"). Pure: the clock is
// always an argument and nothing here reads the database or MiCampus.
// src/panelEnrollment.js reads the rows and hands them here.
//
// What the data does not say is said as unknown: no appointment is `null`, a
// hold list without a reading is `known: false`, a seat count without a reading
// is `null`, never zero.
import type { Meeting } from '../schemas.ts';
import { meetingsOverlap } from '../meetings.ts';
import { DAY, dayKeyToMs, daysBetween, startOfLocalDay } from './time.ts';

export type EnrollmentPhase = 'far' | 'published' | 'open' | 'closed' | 'enrolled';

export type EnrollmentWindow = {
  startsAt: string;
  endsAt: string;
  precision: 'date' | 'datetime';
};

// A date-time of the window is the wall clock of Santo Domingo, as MiCampus
// shows it; a date-only edge covers its whole local day.
function edge(value: string, precision: 'date' | 'datetime', end: boolean): number | null {
  if (precision === 'date') {
    const day = dayKeyToMs(value);
    return day === null ? null : end ? day + DAY - 1 : day;
  }
  const zoned = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.length === 16 ? `${value}:00` : value}-04:00`;
  const ms = Date.parse(zoned);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Where the student stands for the next term. Enrolled wins (the schedule says
 * so); then the appointment decides open or closed; before it, whether
 * MiCampus already published the offer. With no appointment the plan can still
 * be prepared, so it is "far" or "published", never an invented date.
 */
export function enrollmentPhase(input: {
  window: EnrollmentWindow | null;
  offerPublished: boolean;
  enrolled: boolean;
  now: number;
}): EnrollmentPhase {
  if (input.enrolled) return 'enrolled';
  if (input.window) {
    const start = edge(input.window.startsAt, input.window.precision, false);
    const end = edge(input.window.endsAt, input.window.precision, true);
    if (start !== null && end !== null && input.now >= start && input.now <= end) return 'open';
    if (end !== null && input.now > end) return 'closed';
  }
  return input.offerPublished ? 'published' : 'far';
}

/** The appointment with the days left to it, or null when MiCampus has not set one. */
export function appointmentOf(window: EnrollmentWindow | null, now: number) {
  if (!window) return null;
  const start = edge(window.startsAt, window.precision, false);
  if (start === null) return null;
  return {
    startsAt: window.startsAt,
    endsAt: window.endsAt,
    precision: window.precision,
    days: daysBetween(now, start),
  };
}

type Hold = { title: string; description: string | null };

/**
 * The holds as MiCampus wrote them. Without a successful reading the list is
 * unknown, not empty. Whether a hold blocks enrollment is not on MiCampus's
 * page, so nothing here claims it: the screen says what the hold says.
 */
export function holdsReading(input: { holds: readonly Hold[]; readAt: string | null }) {
  if (!input.readAt) return { known: false as const, items: [] };
  return {
    known: true as const,
    readAt: input.readAt,
    items: input.holds.map((hold) => ({ title: hold.title, says: hold.description ?? null })),
  };
}

type DebtCharge = { description: string; dueOn: string; cents: number; currency: string };

/** What is owed that could matter for enrollment: the overdue charges and the next one. */
export function debtReading(account: { charges: readonly DebtCharge[] } | null, now: number) {
  if (!account) return { known: false as const };
  const today = startOfLocalDay(now);
  const rows = [...account.charges]
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
    .map((charge) => {
      const day = dayKeyToMs(charge.dueOn);
      return {
        label: charge.description,
        dueOn: charge.dueOn,
        cents: charge.cents,
        currency: charge.currency,
        daysLeft: day === null ? null : daysBetween(now, day),
        overdue: day !== null && day < today,
      };
    });
  return {
    known: true as const,
    overdue: rows.filter((row) => row.overdue),
    next: rows.find((row) => !row.overdue) ?? null,
  };
}

type PlanRules = { courses: Record<string, { code: string; title: string; prereqs: string[] }> } | null;
export type AskStatus = 'aprobada' | 'en_curso' | 'falta';

/**
 * Why a course is in the proposal: what passing it opens (the courses that ask
 * for it directly, by name) and what it asks for, each with whether the student
 * has it. `pending` is everything of the pensum still to take; what is neither
 * pending nor in progress has been passed. Without the pensum it says nothing
 * (`known: false`) instead of guessing.
 */
export function courseWhy(
  code: string,
  plan: PlanRules,
  standing: { inProgress: ReadonlySet<string>; pending: ReadonlySet<string> }
) {
  if (!plan || !plan.courses[code]) return { opens: [] as string[], asks: [] as { code: string; title: string; status: AskStatus }[], known: false };
  const opens = Object.values(plan.courses)
    .filter((rule) => rule.prereqs.includes(code) && standing.pending.has(rule.code))
    .map((rule) => rule.title)
    .sort((a, b) => a.localeCompare(b, 'es'));
  const asks = plan.courses[code].prereqs.map((prereq) => ({
    code: prereq,
    title: plan.courses[prereq]?.title ?? prereq,
    status: (standing.inProgress.has(prereq) ? 'en_curso' : standing.pending.has(prereq) ? 'falta' : 'aprobada') as AskStatus,
  }));
  return { opens, asks, known: true };
}

export type SeatSnapshotRow = { status: string | null; seatsOpen: number | null; seatsCap: number | null; waitTotal?: number | null; capturedAt: string };
export type SeatPoint = { open: number | null; capacity: number | null; full: boolean | null; waiting: number | null; at: string };

// The seats log keeps UTC as SQLite writes it ("2027-01-19 17:48:00").
function utc(value: string): number {
  const iso = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.replace(' ', 'T')}Z`;
  return Date.parse(iso);
}

function point(row: SeatSnapshotRow): SeatPoint {
  const full =
    row.status === 'closed' || row.status === 'waitlist' ? true : row.seatsOpen === null ? null : row.seatsOpen <= 0;
  return { open: row.seatsOpen, capacity: row.seatsCap, full, waiting: row.waitTotal ?? null, at: new Date(utc(row.capturedAt)).toISOString() };
}

/**
 * The last reading of a section's seats and the last one of the day before it,
 * each with its hour, so the screen can say "6 de 30 cupos; ayer 9".
 */
export function seatReading(snapshots: readonly SeatSnapshotRow[], _now: number) {
  const sorted = snapshots.filter((row) => !Number.isNaN(utc(row.capturedAt))).sort((a, b) => utc(a.capturedAt) - utc(b.capturedAt));
  const last = sorted.at(-1);
  if (!last) return { latest: null, previous: null };
  const dayStart = startOfLocalDay(utc(last.capturedAt));
  const before = sorted.filter((row) => utc(row.capturedAt) < dayStart).at(-1);
  return { latest: point(last), previous: before ? point(before) : null };
}

type Scheduled = { courseId: number; title: string; meetings: readonly Meeting[] };

/** The hours a course takes in the week: its section's and its practice's. */
export function courseMeetings(course: {
  section: { meetings: readonly Meeting[] } | null;
  practice: { section: { meetings: readonly Meeting[] } | null };
}): Meeting[] {
  return [...(course.section?.meetings ?? []), ...(course.practice.section?.meetings ?? [])];
}

/** Every pair of courses that meet at the same time, with the shared days and hours. */
export function planClashes(items: readonly Scheduled[]) {
  const out: { courseIds: [number, number]; titles: [string, string]; days: string[]; start: string; end: string }[] = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      for (const a of items[i].meetings) {
        for (const b of items[j].meetings) {
          if (!meetingsOverlap(a, b)) continue;
          out.push({
            courseIds: [items[i].courseId, items[j].courseId],
            titles: [items[i].title, items[j].title],
            days: a.days.filter((day) => b.days.includes(day)),
            // The shared stretch: the later start to the earlier end ("HH:MM" compares as text).
            start: a.start! > b.start! ? a.start! : b.start!,
            end: a.end! < b.end! ? a.end! : b.end!,
          });
        }
      }
    }
  }
  return out;
}

type SectionInput = {
  id: number;
  section: string | null;
  meetings: readonly Meeting[];
  seats: { latest: { open: number | null; capacity: number | null; full: boolean | null } | null };
};

/**
 * The sections of one course as choices: what each clashes with in the rest of
 * the plan, whether it is full, and whether it can be chosen. A full section
 * cannot be the choice; unknown seats are not full.
 */
export function sectionChoices(input: { sections: readonly SectionInput[]; others: readonly Scheduled[]; currentSectionId: number | null }) {
  return input.sections.map((section) => {
    const clashWith = input.others
      .filter((other) => section.meetings.some((a) => other.meetings.some((b) => meetingsOverlap(a, b))))
      .map((other) => other.title);
    const full = section.seats.latest?.full ?? null;
    return {
      id: section.id,
      current: section.id === input.currentSectionId,
      clashWith,
      full,
      choosable: full !== true,
    };
  });
}

/**
 * When the chosen section filled, the one to propose instead: open, without a
 * clash, with the most seats. The plan itself never changes here: the screen
 * proposes it and waits for the student. Null while the chosen one has seats.
 */
export function fullReplacement(input: { sections: readonly SectionInput[]; others: readonly Scheduled[]; currentSectionId: number | null }) {
  const choices = sectionChoices(input);
  const current = choices.find((choice) => choice.current);
  if (!current || current.full !== true) return null;
  const seatsOf = (id: number) => input.sections.find((s) => s.id === id)?.seats.latest?.open ?? -1;
  const best = choices
    .filter((choice) => !choice.current && choice.full === false && choice.clashWith.length === 0)
    .sort((a, b) => seatsOf(b.id) - seatsOf(a.id))[0];
  return best ? input.sections.find((s) => s.id === best.id) ?? null : null;
}

/** The credits of a plan, or null when any course does not say its credits. */
export function planCredits(courses: readonly { credits: number | null }[]): number | null {
  if (courses.some((course) => course.credits === null || !Number.isFinite(course.credits))) return null;
  return courses.reduce((sum, course) => sum + (course.credits as number), 0);
}

/**
 * "Si 21 créditos es mucho": drop the course that opens the least (none, if
 * one opens nothing), the heaviest among those. Null with one course or less.
 */
export function lighterPlan<T extends { code: string; title: string; credits: number | null; opens: number }>(courses: readonly T[]) {
  if (courses.length < 2) return null;
  const drop = [...courses].sort((a, b) => a.opens - b.opens || (b.credits ?? 0) - (a.credits ?? 0))[0];
  const rest = courses.filter((course) => course !== drop);
  return { drop, courses: rest.length, credits: planCredits(rest) };
}

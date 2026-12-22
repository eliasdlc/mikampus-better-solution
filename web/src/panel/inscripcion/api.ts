import { getJSON, send } from '../../lib/api.ts';
import type { Meeting } from '../../../../src/shared/schemas.ts';
import type { AskStatus, EnrollmentPhase, SeatPoint } from '../../../../src/shared/panel/enrollment.ts';
import type { Estimate } from '../../../../src/shared/panel/finance.ts';

// The answer of GET /api/panel/inscripcion (src/panelEnrollment.js). Nothing
// here talks to MiCampus: saving writes only mikampus's plan.

export type Seats = { latest: SeatPoint | null; previous: SeatPoint | null };

export type Section = {
  id: number;
  section: string | null;
  classNbr: string | null;
  instructor: string | null;
  meetings: Meeting[];
  seats: Seats;
};

export type SectionChoice = Section & { current: boolean; clashWith: string[]; full: boolean | null; choosable: boolean };

export type Ask = { code: string; title: string; status: AskStatus };

export type ProposalCourse = {
  courseId: number | null;
  code: string;
  title: string;
  credits: number | null;
  sectionId: number | null;
  opens: string[];
  asks: Ask[];
  whyKnown: boolean;
  section: Section | null;
  /** Needed when the offer has practices for the course; null while none is chosen. */
  practice: { needed: boolean; section: Section | null };
  sections: SectionChoice[];
  replacement: Section | null;
};

export type Clash = { courseIds: [number, number]; titles: [string, string]; days: string[]; start: string; end: string };

export type OptionCourse = { code: string; title: string; credits: number | null; termLabel: string | null; opens: string[]; asks: Ask[] };
export type BlockedCourse = { code: string; title: string; credits: number | null; reason: 'pide' | 'sin_oferta'; missing: string[] };

export type DebtRow = { label: string; dueOn: string; cents: number; currency: string; daysLeft: number | null; overdue: boolean };

export type Enrollment = {
  generatedAt: string;
  term: { term: string; code: string | null; label: string | null } | null;
  phase: EnrollmentPhase;
  appointment: { startsAt: string; endsAt: string; precision: 'date' | 'datetime'; days: number } | null;
  offer: { published: boolean };
  sources: { appointment: string | null; holds: string | null; account: string | null; seats: string | null };
  blockers: {
    holds: { known: false; items: [] } | { known: true; readAt: string; items: { title: string; says: string | null }[] };
    debt: { known: false } | { known: true; overdue: DebtRow[]; next: DebtRow | null };
    toPass: Ask[];
  };
  proposal: { saved: boolean; planId: number | null; credits: number | null; courses: ProposalCourse[]; clashes: Clash[] };
  estimate: Estimate;
  options: {
    addable: OptionCourse[];
    blocked: BlockedCourse[];
    lighter: { drop: { code: string; title: string; credits: number | null; opens: number }; courses: number; credits: number | null } | null;
  };
  links: { cart: string; pay: string };
};

export type PlanChoice = { code: string; title?: string; sectionId: number | null };

export const fetchEnrollment = () => getJSON('/api/panel/inscripcion') as Promise<Enrollment>;

/** Saves the plan of the term in mikampus. It enrolls nothing. */
export const savePlan = (courses: PlanChoice[]) => send('/api/panel/inscripcion/plan', 'PUT', { courses }) as Promise<Enrollment>;

/** The plan as it stands, as the body of savePlan. */
export function choicesOf(courses: readonly ProposalCourse[]): PlanChoice[] {
  return courses.map((course) => ({ code: course.code, title: course.title, sectionId: course.sectionId }));
}

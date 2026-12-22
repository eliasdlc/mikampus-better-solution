// Trámites: what the university asks of the student that is not studying.
// Today that is the professor evaluation and the holds. Pure: rows and `now`
// come in, the pending list (by date) and what is done come out.

import { daysBetween, toLocalIso } from './time.ts';
import { endOfDay } from './finance.ts';

export type EvaluationState = 'pending' | 'done' | 'unknown';

export type Evaluation = {
  classNbr: string | null;
  course: string;
  component: string | null;
  term: string | null;
  opensOn: string | null; // YYYY-MM-DD
  closesOn: string | null; // YYYY-MM-DD
  state: EvaluationState;
  // The state as MiCampus writes it, so the screen can say what MiCampus says.
  stateText: string;
  // When a reading first saw it done after an earlier one saw it pending; null
  // when it was already done the first time it was read.
  doneAt: number | null;
};

export type Hold = { title: string; description: string | null; severity: string; link: string | null };

// The state column of the evaluation list. A text that matches neither stays
// 'unknown': the screen says MiCampus wrote something mikampus does not know,
// it never counts it as done.
const PENDING = /^(pendiente|pending|abierta|abierto|open|por evaluar|sin evaluar)\b/i;
const DONE = /^(completad[oa]|evaluad[oa]|realizad[oa]|enviad[oa]|complete|completed|submitted|done)\b/i;

export function evaluationState(text: string): EvaluationState {
  const value = String(text ?? '').trim();
  if (PENDING.test(value)) return 'pending';
  if (DONE.test(value)) return 'done';
  return 'unknown';
}

const closesAt = (evaluation: Evaluation) => (evaluation.closesOn ? endOfDay(evaluation.closesOn) : null);

/** The card of Hoy: how many are pending and the first date they close. */
export function evaluationsSummary(evaluations: readonly Evaluation[]): { pending: number; dueAt: string | null } {
  const pending = evaluations.filter((evaluation) => evaluation.state === 'pending');
  const dates = pending.map(closesAt).filter((ms): ms is number => ms !== null);
  return { pending: pending.length, dueAt: dates.length ? toLocalIso(Math.min(...dates)) : null };
}

export type PendingItem =
  | {
      kind: 'evaluation';
      id: string;
      courses: { course: string; component: string | null; term: string | null; stateText: string }[];
      dueAt: string | null;
      daysLeft: number | null;
      opensOn: string | null;
    }
  | {
      kind: 'hold';
      id: string;
      title: string;
      description: string | null;
      blocksEnrollment: boolean | null;
      link: string | null;
      dueAt: null;
      daysLeft: null;
    }
  | {
      kind: 'evaluation_unknown';
      id: string;
      course: string;
      stateText: string;
      dueAt: string | null;
      daysLeft: number | null;
    };

export type DoneItem = { kind: 'evaluation'; id: string; courses: string[]; doneAt: string | null };

/**
 * Only what is pending, by date; undated after the dated ones. The pending
 * evaluations of one closing date are one item (one trip to MiCampus), each
 * course named. What is done is listed apart.
 */
export function buildProcedures(
  input: { holds: readonly Hold[]; evaluations: readonly Evaluation[] | null },
  now: number
): { pending: PendingItem[]; done: DoneItem[] } {
  const pending: PendingItem[] = [];
  const evaluations = input.evaluations ?? [];

  const byClose = new Map<string, Evaluation[]>();
  for (const evaluation of evaluations.filter((e) => e.state === 'pending')) {
    const key = evaluation.closesOn ?? '';
    byClose.set(key, [...(byClose.get(key) ?? []), evaluation]);
  }
  for (const [closesOn, group] of byClose) {
    const dueMs = closesOn ? endOfDay(closesOn) : null;
    pending.push({
      kind: 'evaluation',
      id: `evaluation:${closesOn || 'sin-fecha'}`,
      courses: group
        .map((e) => ({ course: e.course, component: e.component, term: e.term, stateText: e.stateText }))
        .sort((a, b) => a.course.localeCompare(b.course)),
      dueAt: dueMs === null ? null : toLocalIso(dueMs),
      daysLeft: dueMs === null ? null : daysBetween(now, dueMs),
      opensOn: group.map((e) => e.opensOn).filter(Boolean).sort()[0] ?? null,
    });
  }
  for (const evaluation of evaluations.filter((e) => e.state === 'unknown')) {
    const dueMs = closesAt(evaluation);
    pending.push({
      kind: 'evaluation_unknown',
      id: `evaluation-unknown:${evaluation.classNbr ?? evaluation.course}`,
      course: evaluation.course,
      stateText: evaluation.stateText,
      dueAt: dueMs === null ? null : toLocalIso(dueMs),
      daysLeft: dueMs === null ? null : daysBetween(now, dueMs),
    });
  }
  input.holds.forEach((hold, index) => {
    pending.push({
      kind: 'hold',
      id: `hold:${index}`,
      title: hold.title,
      description: hold.description,
      // 'unknown' is "MiCampus did not say", not "it does not block".
      blocksEnrollment: hold.severity === 'blocking' ? true : hold.severity === 'info' ? false : null,
      link: hold.link,
      dueAt: null,
      daysLeft: null,
    });
  });

  pending.sort((a, b) => {
    if (a.dueAt && b.dueAt) return Date.parse(a.dueAt) - Date.parse(b.dueAt);
    if (a.dueAt) return -1;
    if (b.dueAt) return 1;
    return 0;
  });

  const doneEvaluations = evaluations.filter((e) => e.state === 'done');
  const done: DoneItem[] = doneEvaluations.length
    ? [
        {
          kind: 'evaluation',
          id: 'evaluation:done',
          courses: doneEvaluations.map((e) => e.course).sort((a, b) => a.localeCompare(b)),
          doneAt: (() => {
            const seen = doneEvaluations.map((e) => e.doneAt);
            // One date only when every course has one: otherwise it is unknown.
            return seen.every((at): at is number => at !== null) ? toLocalIso(Math.max(...seen)) : null;
          })(),
        },
      ]
    : [];
  return { pending, done };
}

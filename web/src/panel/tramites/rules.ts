import { parseServerDate } from '../../lib/time.ts';
import { shortDate, time } from '../format.ts';
import type { PendingItem, SourceRead, TramitesPage } from './api.ts';

// The rules of the Trámites screen, pure so a test can pin them
// (scripts/test-panel-tramites-screen.mjs): the three truths about holds, the
// two about the evaluation, when the screen may say "nothing pending", the
// words of a date and of a hold. Nothing here reads a clock: the date is injected.

/** The Student Center of MiCampus: where a hold is read and where the way out of every state leads. */
export const MICAMPUS_STUDENT_CENTER =
  'https://micampus.pucmm.edu.do/psp/cs92pro/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL?Page=SSS_STUDENT_CENTER&Action=U';

/**
 * What mikampus knows about the holds. The three never mix: not read yet, read
 * and empty, could not be read. `failed` keeps the holds of the earlier reading
 * (if any), because a failed reading is not an empty one.
 */
export type HoldsTruth = 'not_read' | 'read_empty' | 'present' | 'failed';

export function holdsTruth(source: SourceRead, holds: number): HoldsTruth {
  if (!source || source.status === 'never_synced') return holds > 0 ? 'present' : 'not_read';
  if (source.status === 'failing') return 'failed';
  return holds > 0 ? 'present' : 'read_empty';
}

/** What mikampus knows about the professor evaluation: switched off, nothing stored yet, or read. */
export type EvaluationsTruth = 'gated' | 'unread' | 'known';

export function evaluationsTruth(evaluations: TramitesPage['evaluations']): EvaluationsTruth {
  if (evaluations.known) return 'known';
  return evaluations.reason === 'sin_verificar' ? 'gated' : 'unread';
}

export const holdsOf = (pending: readonly PendingItem[]) => pending.filter((item): item is Extract<PendingItem, { kind: 'hold' }> => item.kind === 'hold');

/**
 * "No le debes ningún trámite a la universidad" is said only when both readings
 * exist and both are empty. One reading missing is not "nothing": it is "I have
 * not looked".
 */
export function isAllClear(page: Pick<TramitesPage, 'evaluations' | 'pending' | 'sources'>): boolean {
  return (
    evaluationsTruth(page.evaluations) === 'known' &&
    holdsTruth(page.sources.holds, holdsOf(page.pending).length) === 'read_empty' &&
    page.pending.length === 0
  );
}

/** The figure of an item with a date: `3 días`, `1 día`, `hoy`, or `cerró` when it is past. */
export function daysFigure(daysLeft: number | null): string | null {
  if (daysLeft === null) return null;
  if (daysLeft < 0) return 'cerró';
  if (daysLeft === 0) return 'hoy';
  return daysLeft === 1 ? '1 día' : `${daysLeft} días`;
}

/** `vie 22 ene, 11:59 p. m.` from the ISO of the API, the clock read from the string itself. */
export function closesWords(dueAt: string | null): string | null {
  const match = dueAt ? /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(dueAt) : null;
  return match ? `${shortDate(match[1])}, ${time(match[2])}` : null;
}

/** `Redes I`, `Redes I y Ética profesional`, `A, B y C`. */
export function courseList(courses: readonly string[]): string {
  if (courses.length <= 1) return courses[0] ?? '';
  return `${courses.slice(0, -1).join(', ')} y ${courses[courses.length - 1]}`;
}

/** The line under the title: how many things wait, and how many of them hold enrollment. */
export function summaryLine(pending: readonly PendingItem[]): string {
  const total = pending.length;
  if (total === 0) return 'Nada pendiente.';
  const blocking = holdsOf(pending).filter((hold) => hold.blocksEnrollment === true).length;
  const head = total === 1 ? 'Una cosa pendiente' : `${total} cosas pendientes`;
  if (blocking === 0) return `${head}.`;
  return blocking === 1 ? `${head}; una frena tu inscripción.` : `${head}; ${blocking} frenan tu inscripción.`;
}

/**
 * Whether a hold stops enrollment. The portal does not publish it, so today
 * every hold arrives `null` and the screen says it does not know; the true and
 * false words are for the day the portal does.
 */
export function blocksWords(blocks: boolean | null): string {
  if (blocks === true) return 'Frena tu inscripción.';
  if (blocks === false) return 'No frena tu inscripción.';
  return 'MiCampus no dice si frena tu inscripción: el portal no publica ese dato.';
}

/** A link of MiCampus is offered only if it is a web link; the Student Center is the way out otherwise. */
export function holdLink(link: string | null): string {
  if (!link) return MICAMPUS_STUDENT_CENTER;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' || url.protocol === 'http:' ? link : MICAMPUS_STUDENT_CENTER;
  } catch {
    return MICAMPUS_STUDENT_CENTER;
  }
}

/** `hoy, 1:48 p. m.`, or the day when it was not today; null when it was never read. */
export function readWhen(source: SourceRead, now: Date): string | null {
  if (!source?.lastSuccessAt) return null;
  const at = parseServerDate(source.lastSuccessAt);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.toDateString() === now.toDateString() ? 'hoy' : shortDate(at)}, ${time(at)}`;
}

/** `readWhen` for a sentence the state blocks of ui/States finish themselves: no second period after "p. m.". */
export function readAtWords(source: SourceRead, now: Date): string | undefined {
  return readWhen(source, now)?.replace(/\.$/, '');
}

/** The id a hold carries in its path: `hold:2` is `/tramites/retencion/2`, whatever its place in the list. */
export function holdPathId(hold: { id: string }): string {
  return hold.id.replace(/^hold:/, '');
}

/** The hold a path id names (`0`, `1`...), or null when there is none such. */
export function holdAt(pending: readonly PendingItem[], id: string | undefined) {
  if (id === undefined || !/^\d+$/.test(id)) return null;
  return holdsOf(pending).find((hold) => hold.id === `hold:${id}`) ?? null;
}

/** What a done evaluation says about when: the day it was first seen done, or that mikampus does not know. */
export function doneWords(doneAt: string | null): string {
  const match = doneAt ? /^(\d{4}-\d{2}-\d{2})/.exec(doneAt) : null;
  return match ? `Hecha el ${shortDate(match[1])}.` : 'MiCampus la marca hecha; no sé desde cuándo.';
}

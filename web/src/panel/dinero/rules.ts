import { parseServerDate } from '../../lib/time.ts';
import { moneyFromCents, shortDate, time } from '../format.ts';
import type { DineroPage, DueRow, Estimate, PaymentRow, SourceRead } from './api.ts';

// The rules of the Dinero screen, pure so a test can pin them
// (scripts/test-panel-dinero-screen.mjs): which state applies, what is
// overdue, the order of the rows and the lines of the estimate. Nothing here
// computes an amount: the API sends them in cents and `moneyFromCents` writes them.

/**
 * Which of the six truths the page is in. They never mix: a switched-off
 * reader is not "you owe nothing", and "MiCampus listed no charges" is not
 * "MiCampus said there is nothing due".
 */
export type DineroState =
  | 'gated' // the reader ships switched off until its first live reading
  | 'unread' // switched on, but no reading has stored an account yet
  | 'mixed' // charges in more than one currency: not added
  | 'nothing_due' // MiCampus said so
  | 'unsaid' // no charges listed and MiCampus did not say there are none
  | 'owed';

export function dineroState(page: Pick<DineroPage, 'reason' | 'nothingDue' | 'owed' | 'due'>): DineroState {
  if (page.reason === 'sin_verificar') return 'gated';
  if (page.reason === 'sin_lectura') return 'unread';
  if (page.reason === 'monedas_distintas') return 'mixed';
  if (page.nothingDue) return 'nothing_due';
  if (page.due.length === 0) return 'unsaid';
  return 'owed';
}

/** By date, then by name, so two charges of one day keep a stable order. */
export function orderDue(rows: readonly DueRow[]): DueRow[] {
  return [...rows].sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.label.localeCompare(b.label));
}

export const isOverdue = (row: Pick<DueRow, 'daysLeft'>) => row.daysLeft < 0;

/** `en 3 días, vie 22 ene`, `hoy, vie 22 ene`, `venció hace 2 días, mié 20 ene`. */
export function dueWords(row: Pick<DueRow, 'daysLeft' | 'dueOn'>): string {
  const exact = shortDate(row.dueOn);
  const days = row.daysLeft;
  if (days < 0) return `venció ${days === -1 ? 'ayer' : `hace ${-days} días`}, ${exact}`;
  if (days === 0) return `vence hoy, ${exact}`;
  if (days === 1) return `mañana, ${exact}`;
  return `en ${days} días, ${exact}`;
}

/**
 * The installments of one cycle as a bar: `of` segments, the ones before the
 * first charge still owed filled. Only when every charge is an installment of
 * the same plan, consecutive and reaching the last one; anything else has no bar
 * rather than a guessed one. Charges Due lists only what is owed, so a paid
 * installment is an earlier one that is no longer on it. A missing later one
 * could be paid or not billed yet.
 */
export function installmentBar(rows: readonly DueRow[]): { total: number; paid: number; left: number } | null {
  if (rows.length === 0 || rows.some((row) => row.installment === null)) return null;
  const plans = new Set(rows.map((row) => row.installment!.of));
  if (plans.size !== 1) return null;
  const total = rows[0].installment!.of;
  const numbers = rows.map((row) => row.installment!.n).sort((a, b) => a - b);
  if (numbers.some((n, index) => index > 0 && n !== numbers[index - 1] + 1)) return null;
  if (numbers[numbers.length - 1] !== total) return null;
  return { total, paid: numbers[0] - 1, left: numbers.length };
}

/** The cycle all the charges belong to, or null when they differ or MiCampus does not say. */
export function dueCycle(rows: readonly DueRow[]): string | null {
  const terms = new Set(rows.map((row) => row.term));
  const [only] = terms;
  return terms.size === 1 && only ? only : null;
}

/** The latest payments first, as many as the card has room for. */
export function recentPayments(history: readonly PaymentRow[], limit = 4): PaymentRow[] {
  return [...history].sort((a, b) => b.postedOn.localeCompare(a.postedOn)).slice(0, limit);
}

/** `hoy, 1:48 p. m.`, the day when it was not today; null when it was never read. */
export function readWhen(source: SourceRead, now: Date): string | null {
  if (!source?.lastSuccessAt) return null;
  const at = parseServerDate(source.lastSuccessAt);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.toDateString() === now.toDateString() ? 'hoy' : shortDate(at)}, ${time(at)}`;
}

/**
 * The same, for a sentence the state blocks of ui/States finish themselves
 * ("Lo que ves es de hoy, 1:48 p. m."): without the period of "p. m.", so the
 * sentence does not end in two.
 */
export function readAtWords(source: SourceRead, now: Date): string | undefined {
  return readWhen(source, now)?.replace(/\.$/, '');
}

/** `leído hoy, 1:48 p. m., de MiCampus`. */
export function readLine(source: SourceRead, now: Date): string {
  const when = readWhen(source, now);
  return when ? `leído ${when}, de MiCampus` : 'Todavía no se ha leído de MiCampus';
}

export type EstimateLine = { label: string; cents: number };

/**
 * The calculation of the estimate, line by line, from the numbers the API
 * sends. Fixed charges are not split out: MiCampus does not split them, so the
 * calculation says what it includes instead of inventing a second line.
 */
export function estimateLines(estimate: Extract<Estimate, { available: true }>): EstimateLine[] {
  const { basis } = estimate;
  return [
    { label: `Lo que cuesta ${basis.term}`, cents: basis.termTotal },
    { label: `Entre ${basis.credits} créditos: por crédito`, cents: estimate.pricePerCredit },
    { label: `${estimate.credits} créditos de ${estimate.term}`, cents: estimate.total },
  ];
}

/** The estimate says which piece is missing, in the words the API names it. */
export function missingWords(missing: readonly string[]): string {
  return missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} y ${missing[missing.length - 1]}`;
}

/** `RD$ 18,450` split into its currency and its figure, for the large number. */
export function splitMoney(cents: number | null | undefined, currency: string | null | undefined): { unit: string; figure: string } {
  const text = moneyFromCents(cents, currency);
  // A missing amount or currency reads "sin dato" whole, never split.
  if (cents == null || !currency) return { unit: '', figure: text };
  const at = text.indexOf(' ');
  return at < 0 ? { unit: '', figure: text } : { unit: text.slice(0, at), figure: text.slice(at + 1) };
}

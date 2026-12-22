// One formatter per type (DESIGN.md, "Un formateador por tipo"). A value reads
// the same on every screen because it is written once, here. All functions are
// pure: the clock is always an argument, so a test can pin it.
//
// A missing value never turns into a zero or today's date: it reads as an
// explicit "sin dato", "sin fecha" or "sin hora" (never invent a number).

const DAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'] as const;
const DAYS_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const;
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const;
const MONTHS_LONG = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

export type DateInput = string | Date | null | undefined;

type Day = { year: number; month: number; day: number };

// A date-only string is a calendar day: parsing it with `new Date` would read
// it as UTC midnight and show the previous day west of Greenwich. Anything else
// goes through Date and is read in local time, which is what the student sees.
function toDay(input: DateInput): Day | null {
  if (input == null) return null;
  if (input instanceof Date) {
    return Number.isNaN(input.getTime())
      ? null
      : { year: input.getFullYear(), month: input.getMonth() + 1, day: input.getDate() };
  }
  const m = input.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/);
  if (m && !/[Zz]$|[+-]\d{2}:?\d{2}$/.test(input)) {
    const candidate = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    return isRealDay(candidate) ? candidate : null;
  }
  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? null : toDay(parsed);
}

function isRealDay({ year, month, day }: Day): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function dayNumber({ year, month, day }: Day): number {
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function weekday(day: Day): number {
  return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
}

/** `RD$ 18,450`. Cents appear only when the amount has them. */
export function money(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return 'sin dato';
  const cents = Math.round(Math.abs(amount) * 100) % 100 !== 0;
  const body = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
  return `${amount < 0 ? '-' : ''}RD$ ${body}`;
}

/**
 * The amounts of the API: integer cents with their currency. `RD$ 18,450` for
 * 1845000 DOP. Another currency keeps its own code, and a missing currency is
 * "sin dato": a figure without its currency could read as pesos.
 */
export function moneyFromCents(cents: number | null | undefined, currency: string | null | undefined): string {
  if (cents == null || !Number.isFinite(cents) || !currency) return 'sin dato';
  const pesos = money(cents / 100);
  return currency === 'DOP' ? pesos : pesos.replace('RD$', currency);
}

/** `vie 22 ene` */
export function shortDate(input: DateInput): string {
  const d = toDay(input);
  if (!d) return 'sin fecha';
  return `${DAYS_SHORT[weekday(d)]} ${d.day} ${MONTHS_SHORT[d.month - 1]}`;
}

/** `viernes 22 de enero` */
export function longDate(input: DateInput): string {
  const d = toDay(input);
  if (!d) return 'sin fecha';
  return `${DAYS_LONG[weekday(d)]} ${d.day} de ${MONTHS_LONG[d.month - 1]}`;
}

/** Relative first, exact after (DAT-03): `en 3 días, vie 22 ene`. */
export function relativeThenExact(input: DateInput, now: Date): string {
  const d = toDay(input);
  const today = toDay(now);
  if (!d || !today) return 'sin fecha';
  const diff = dayNumber(d) - dayNumber(today);
  let relative: string;
  if (diff === 0) relative = 'hoy';
  else if (diff === 1) relative = 'mañana';
  else if (diff === -1) relative = 'ayer';
  else if (diff > 0) relative = `en ${diff} días`;
  else relative = `hace ${-diff} días`;
  return `${relative}, ${shortDate(input)}`;
}

/** `1:48 p. m.` Accepts a Date, an ISO date-time or a bare `HH:MM`. */
export function time(input: DateInput): string {
  if (input == null) return 'sin hora';
  let hours: number;
  let minutes: number;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return 'sin hora';
    hours = input.getHours();
    minutes = input.getMinutes();
  } else {
    const bare = input.match(/^(\d{1,2}):(\d{2})$/);
    const stamped = input.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})/);
    const m = bare ?? stamped;
    if (m && !/[Zz]$|[+-]\d{2}:?\d{2}$/.test(input)) {
      hours = Number(m[1]);
      minutes = Number(m[2]);
    } else {
      const parsed = new Date(input);
      if (Number.isNaN(parsed.getTime())) return 'sin hora';
      hours = parsed.getHours();
      minutes = parsed.getMinutes();
    }
  }
  if (hours > 23 || minutes > 59) return 'sin hora';
  const suffix = hours < 12 ? 'a. m.' : 'p. m.';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

/** Closes a sentence that may already end in a period, as `1:48 p. m.` does. */
export function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Academic time is always a cycle, `2027-1`; never a bare year or a month. */
export function cycle(year: number, period: number): string {
  if (!Number.isInteger(year) || !Number.isInteger(period) || period < 1 || period > 3) return 'sin ciclo';
  return `${year}-${period}`;
}

/**
 * The cycle a term belongs to from the day it starts. The three cycles begin in
 * January, late April and September (shared/terms.ts), so the start month is
 * enough: Jan to Mar is 1, Apr to Aug is 2, Sep to Dec is 3.
 */
export function cycleFromStart(startDate: DateInput): string {
  const d = toDay(startDate);
  if (!d) return 'sin ciclo';
  const period = d.month <= 3 ? 1 : d.month <= 8 ? 2 : 3;
  return cycle(d.year, period);
}

/**
 * The official career percentage: credits taken over credits required at the
 * root of the pensum. `null` when either number is unknown, so the navigation
 * shows the label alone until the data exists.
 */
export function careerPercent(units: { taken: number | null; required: number | null } | null | undefined): number | null {
  if (!units || units.taken == null || units.required == null) return null;
  if (!Number.isFinite(units.taken) || !Number.isFinite(units.required) || units.required <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((units.taken / units.required) * 100)));
}

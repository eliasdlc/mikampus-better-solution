// How Inscripción says things. Pure, so a test pins every sentence
// (scripts/test-panel-inscripcion-copy.mjs). User-facing text in Dominican
// Spanish, de tú; a value the data does not have reads as unknown.
import type { Meeting } from '../../../../src/shared/schemas.ts';
import type { AskStatus } from '../../../../src/shared/panel/enrollment.ts';
import { shortDate, time } from '../format.ts';

const DAY_SHORT: Record<string, string> = { Mo: 'lun', Tu: 'mar', We: 'mié', Th: 'jue', Fr: 'vie', Sa: 'sáb', Su: 'dom' };
const DAY_LONG: Record<string, string> = { Mo: 'lunes', Tu: 'martes', We: 'miércoles', Th: 'jueves', Fr: 'viernes', Sa: 'sábado', Su: 'domingo' };
export const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr'] as const;
export const WEEK_LABELS: Record<string, string> = { Mo: 'Lun', Tu: 'Mar', We: 'Mié', Th: 'Jue', Fr: 'Vie', Sa: 'Sáb', Su: 'Dom' };

/**
 * When something was read: "hoy, 1:48 p. m." or "lun 18 ene, 1:48 p. m.". The
 * sync log keeps UTC without a zone, so a bare stamp is read as UTC.
 */
export function readWhen(stamp: string | null | undefined, now: Date): string | null {
  if (!stamp) return null;
  const zoned = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(stamp) ? stamp : `${stamp.replace(' ', 'T')}Z`;
  const at = new Date(zoned);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.toDateString() === now.toDateString() ? 'hoy' : shortDate(at)}, ${time(at)}`;
}

type Appointment = { startsAt: string; endsAt: string; precision: 'date' | 'datetime'; days: number } | null;

/** The figure of the visor and its line: the days to the appointment, or the state of enrollment. */
export function visorOf(phase: string, appointment: Appointment, termLabel: string | null): { figure: string; caption: string } {
  const day = (iso: string, precision: 'date' | 'datetime') => (precision === 'datetime' ? `${shortDate(iso)}, ${time(iso)}` : shortDate(iso));
  if (phase === 'enrolled') return { figure: 'Inscrita', caption: termLabel ? `en ${termLabel}` : 'en el próximo ciclo' };
  if (phase === 'open' && appointment) {
    return { figure: 'Abierta', caption: `desde el ${day(appointment.startsAt, appointment.precision)}; cierra el ${day(appointment.endsAt, appointment.precision)}` };
  }
  if (phase === 'closed' && appointment) return { figure: 'Cerrada', caption: `cerró el ${day(appointment.endsAt, appointment.precision)}` };
  if (!appointment) return { figure: 'Sin cita', caption: 'MiCampus todavía no pone tu cita.' };
  const figure = appointment.days <= 0 ? 'Hoy' : appointment.days === 1 ? '1 día' : `${appointment.days} días`;
  return { figure, caption: `para tu cita: ${day(appointment.startsAt, appointment.precision)}` };
}

/** "a, b y c"; "e" before the sound i ("Redes II e Ingeniería"). */
export function listEs(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  const last = items.at(-1)!;
  return `${items.slice(0, -1).join(', ')} ${/^(h?[ií])(?!e)/i.test(last) ? 'e' : 'y'} ${last}`;
}

/** Ends with one period: "a. m." already brings it. */
export function sentence(text: string): string {
  return text.replace(/\.?$/, '.');
}

/** Keeps "9:00 a. m." on one line. */
export function keepHour(text: string): string {
  return text.replace(/ ([ap])\. m\./g, ' $1. m.');
}

const ASK_STATUS: Record<AskStatus, string> = {
  aprobada: 'aprobada',
  en_curso: 'la llevas ahora',
  falta: 'todavía no la tienes',
};

/** Why a course is in the plan: what it opens and what it asks for, and whether you have it. */
export function whyLine(course: { whyKnown: boolean; opens: readonly string[]; asks: readonly { title: string; status: AskStatus }[] }): string {
  if (!course.whyKnown) return 'Tu pénsum no me dice qué abre ni qué pide.';
  const opens = course.opens.length ? `Abre ${listEs(course.opens)}.` : 'No abre otra: puede esperar.';
  const asks = course.asks.length
    ? `Pide ${listEs(course.asks.map((ask) => `${ask.title}: ${ASK_STATUS[ask.status]}`))}.`
    : 'No pide ninguna.';
  return `${opens} ${asks}`;
}

/** "8:00 a 10:00 a. m.": the suffix once when both ends share it. */
export function rangeLine(start: string, end: string): string {
  const from = time(start);
  const to = time(end);
  return from.slice(-5) === to.slice(-5) ? `${from.slice(0, -6)} a ${to}` : `${from} a ${to}`;
}

/** "lun y mié, 8:00 a 10:00 a. m.; vie, 9:00 a. m. a 12:00 p. m." */
export function meetingsLine(meetings: readonly Meeting[]): string {
  const parts = meetings
    .filter((meeting) => meeting.start && meeting.end && meeting.days.length)
    .map((meeting) => `${listEs(meeting.days.map((day) => DAY_SHORT[day] ?? day))}, ${rangeLine(meeting.start!, meeting.end!)}`);
  return parts.length ? parts.join('; ') : 'sin horario publicado';
}

type Point = { open: number | null; capacity: number | null; full: boolean | null } | null;

/** Today's seats as the figure, yesterday's after it: { "14", "de 30 cupos; ayer 15" }. */
export function seatsLine(seats: { latest: Point; previous: Point }): { figure: string | null; rest: string } {
  const { latest, previous } = seats;
  if (!latest || (latest.open === null && latest.full !== true)) return { figure: null, rest: 'sin lectura de cupos' };
  const yesterday =
    previous?.open == null ? '' : previous.open === latest.open ? '; igual que ayer' : `; ayer ${previous.open}`;
  if (latest.full) return { figure: null, rest: `sin cupo${yesterday}` };
  const capacity = latest.capacity == null ? 'cupos' : `de ${latest.capacity} cupos`;
  return { figure: String(latest.open), rest: `${capacity}${yesterday}` };
}

const STOP = new Set(['de', 'del', 'la', 'el', 'y', 'en', 'a', 'los', 'las']);
const ROMAN = /^(I|II|III|IV|V|VI)$/;

/** The name in a 12 px block of the week: "Ing. soft. II", "IA", "Gestión". */
export function shortName(title: string): string {
  const words = title.trim().split(/\s+/);
  const roman = ROMAN.test(words.at(-1) ?? '') ? words.pop()! : null;
  const tail = roman ? ` ${roman}` : '';
  const base = words.join(' ');
  if (base.length <= 10) return `${base}${tail}`;
  const content = words.filter((word) => !STOP.has(word.toLowerCase()));
  if (content[0] && content[0].length <= 9) return `${content[0]}${tail}`;
  if (!roman && content.length === 2) return content.map((word) => word[0].toUpperCase()).join('');
  return `${content
    .slice(0, 2)
    .map((word, i) => `${word.slice(0, i === 0 ? 3 : 4)}.`)
    .join(' ')}${tail}`;
}

type Dropping = {
  title: string;
  section: { seats: { latest: Point; previous: Point } } | null;
  sections: readonly { section: string | null; seats: { latest: Point }; current: boolean; clashWith: readonly string[]; full: boolean | null }[];
};

/**
 * The course whose chosen section lost the most seats since yesterday (2 or
 * more), with the section that would also fit if it fills: open, no clash,
 * the most seats. "Redes II baja rápido: 9 cupos ayer, 6 hoy."
 */
export function fastestDrop(courses: readonly Dropping[]) {
  let best: { title: string; previous: number; latest: number; alternative: string | null } | null = null;
  for (const course of courses) {
    const latest = course.section?.seats.latest?.open;
    const previous = course.section?.seats.previous?.open;
    if (latest == null || previous == null || latest <= 0 || previous - latest < 2) continue;
    if (best && previous - latest <= best.previous - best.latest) continue;
    const alternative =
      course.sections
        .filter((s) => !s.current && s.full === false && s.clashWith.length === 0)
        .sort((a, b) => (b.seats.latest?.open ?? 0) - (a.seats.latest?.open ?? 0))[0]?.section ?? null;
    best = { title: course.title, previous, latest, alternative };
  }
  return best;
}

type Placed = {
  section: { seats: { latest: { full: boolean | null } | null } } | null;
  practice: { needed: boolean; section: unknown };
};

/**
 * What the title can claim of the published plan. "Sin choques" needs every
 * hour: with a course without a section, or a practice not chosen, it says that.
 */
export function planState(courses: readonly Placed[], clashes: number): string {
  if (clashes > 0) return clashes === 1 ? 'con un choque' : `con ${clashes} choques`;
  const loose = courses.filter((course) => !course.section).length;
  if (loose > 0) return loose === 1 ? 'una sin sección' : `${loose} sin sección`;
  const practices = courses.filter((course) => course.practice.needed && !course.practice.section).length;
  if (practices > 0) return practices === 1 ? 'falta una práctica' : `faltan ${practices} prácticas`;
  return 'sin choques';
}

/** The title while enrollment is open: "siguen con cupo" only when every section was read. */
export function openTitle(courses: readonly Placed[]): string {
  const n = courses.length;
  const full = courses.filter((course) => course.section?.seats.latest?.full === true).length;
  if (full > 0) return full === 1 ? `Una de tus ${n} materias se llenó` : `${full} de tus ${n} materias se llenaron`;
  if (courses.some((course) => course.section?.seats.latest?.full !== false)) return `Tu plan: ${n} ${n === 1 ? 'materia' : 'materias'}`;
  return n === 1 ? 'Tu materia sigue con cupo' : `Tus ${n} materias siguen con cupo`;
}

type Scheduled = { title: string; meetings: readonly Meeting[] };

/** The days the week draws: Monday to Friday, and the weekend only when there is class. */
export function weekDays(courses: readonly Scheduled[]): string[] {
  const used = new Set(slots(courses).map((slot) => slot.day));
  return [...WEEK, ...['Sa', 'Su'].filter((day) => used.has(day))];
}
type Slot = { title: string; day: string; start: string; end: string };

function slots(courses: readonly Scheduled[]): Slot[] {
  return courses.flatMap((course) =>
    course.meetings
      .filter((meeting) => meeting.start && meeting.end)
      .flatMap((meeting) => meeting.days.map((day) => ({ title: course.title, day, start: meeting.start!, end: meeting.end! })))
  );
}

/** The sections of a course in reading order: yours, what fits, what clashes, the full ones. */
export function orderChoices<T extends { current: boolean; full: boolean | null; clashWith: readonly string[] }>(choices: readonly T[]): T[] {
  const rank = (choice: T) => (choice.current ? 0 : choice.full ? 3 : choice.clashWith.length ? 2 : 1);
  return [...choices].sort((a, b) => rank(a) - rank(b));
}

/** The days that end later with another section: "Martes y jueves sales a las 8:00 p. m.", or null. */
export function laterLine(others: readonly Scheduled[], next: readonly Meeting[], current: readonly Meeting[]): string | null {
  const endOf = (meetings: readonly Meeting[], day: string) =>
    slots([...others, { title: '', meetings }])
      .filter((slot) => slot.day === day)
      .map((slot) => slot.end)
      .sort()
      .at(-1) ?? '';
  const later = Object.keys(DAY_LONG).filter((day) => endOf(next, day) > endOf(current, day));
  if (!later.length) return null;
  const latest = later.map((day) => endOf(next, day)).sort().at(-1)!;
  const days = listEs(later.filter((day) => endOf(next, day) === latest).map((day) => DAY_LONG[day]));
  return sentence(`${days[0].toUpperCase()}${days.slice(1)} sales a las ${time(latest)}`);
}

/** Who waits for a full section, when the reading says it. */
export function waitLine(point: { waiting: number | null } | null): string | null {
  if (!point?.waiting) return null;
  return point.waiting === 1 ? 'Una persona en lista de espera.' : `${point.waiting} personas en lista de espera.`;
}

/** "Empiezas a las 8:00 a. m., el viernes a las 9:00 a. m. Lo más tarde que sales es a las 4:00 p. m., el martes." */
export function weekSummary(courses: readonly Scheduled[]): string | null {
  const all = slots(courses);
  if (!all.length) return null;
  const days = [...new Set(all.map((slot) => slot.day))].sort((a, b) => Object.keys(DAY_LONG).indexOf(a) - Object.keys(DAY_LONG).indexOf(b));
  const firstOf = new Map(days.map((day) => [day, all.filter((s) => s.day === day).map((s) => s.start).sort()[0]]));
  const counts = new Map<string, number>();
  for (const start of firstOf.values()) counts.set(start, (counts.get(start) ?? 0) + 1);
  const usual = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const exceptions = days.filter((day) => firstOf.get(day) !== usual).map((day) => `el ${DAY_LONG[day]} a las ${time(firstOf.get(day)!)}`);
  const latest = all.map((slot) => slot.end).sort().at(-1)!;
  const latestDays = days.filter((day) => all.some((slot) => slot.day === day && slot.end === latest)).map((day) => DAY_LONG[day]);
  const start = sentence(`Empiezas a las ${time(usual)}${exceptions.length ? `, ${listEs(exceptions)}` : ''}`);
  return `${start} Lo más tarde que sales es a las ${time(latest)}, el ${listEs(latestDays)}.`;
}

/** The week in words, one line a day, for a screen reader. */
export function weekText(courses: readonly Scheduled[]): string {
  const all = slots(courses);
  return Object.keys(DAY_LONG)
    .filter((day) => all.some((slot) => slot.day === day))
    .map((day) => {
      const today = all.filter((slot) => slot.day === day).sort((a, b) => a.start.localeCompare(b.start));
      const name = DAY_LONG[day][0].toUpperCase() + DAY_LONG[day].slice(1);
      return `${name}: ${today.map((slot) => `${slot.title}, ${rangeLine(slot.start, slot.end)}`).join('; ')}`;
    })
    .join('\n');
}

/** The hours the week draws: from the first class to the last, on even hours. */
export function weekHours(courses: readonly Scheduled[]): { from: number; to: number } | null {
  const all = slots(courses);
  if (!all.length) return null;
  const hours = (hhmm: string) => Number(hhmm.slice(0, 2)) + Number(hhmm.slice(3, 5)) / 60;
  const first = Math.min(...all.map((slot) => hours(slot.start)));
  const last = Math.max(...all.map((slot) => hours(slot.end)));
  const from = Math.floor(first / 2) * 2;
  return { from, to: Math.max(from + 2, Math.ceil(last / 2) * 2) };
}

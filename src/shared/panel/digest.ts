// Avisos: one digest a day and, apart from it, three notices for what cannot be
// undone (a single-attempt quiz, a payment, the enrollment appointment). Pure:
// the readings of Hoy and Cambios and `now` come in, the words go out, all in
// Santo Domingo time. src/digest.js reads the database and sends.
//
// What leaves this module may travel to an external channel the student turned
// on, so it never carries a grade value or an amount: a change says "nota nueva
// en Quiz 1", never the grade, and a payment says when, never how much.

import { DAY, HOUR, atLocalTime, daysBetween, localDayKey, localParts, startOfLocalDay } from './time.ts';
import type { AgendaItem } from './today.ts';
import type { Change } from './changes.ts';

// ── Words ──────────────────────────────────────────────────────────────────

const WEEKDAY_LONG = { Mo: 'lunes', Tu: 'martes', We: 'miércoles', Th: 'jueves', Fr: 'viernes', Sa: 'sábado', Su: 'domingo' } as const;

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `4:00 p. m.`, the clock of the student. */
export function clockLabel(ms: number): string {
  const minutes = localParts(ms).minutes;
  const hours = Math.floor(minutes / 60);
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(minutes % 60).padStart(2, '0')} ${hours < 12 ? 'a. m.' : 'p. m.'}`;
}

/** `martes 19` */
export function dayLabel(ms: number): string {
  const { weekday, day } = localParts(ms);
  return `${WEEKDAY_LONG[weekday]} ${day}`;
}

/** `hoy`, `mañana`, `ayer` or `el viernes 22`, relative to `now`. */
export function relativeDay(ms: number, now: number): string {
  const days = daysBetween(now, ms);
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  if (days === -1) return 'ayer';
  return `el ${dayLabel(ms)}`;
}

// "a. m." already ends in a period: a sentence that ends on a time keeps one.
const sentence = (text: string) => (text.endsWith('.') ? text : `${text}.`);

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** `a, b y c`; past `max` the rest is counted: `a, b y 3 más`. */
function listOf(items: readonly string[], max = 3): string {
  const shown = items.length > max ? [...items.slice(0, max - 1), `${items.length - (max - 1)} más`] : [...items];
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} y ${shown[shown.length - 1]}`;
}

// ── The digest ─────────────────────────────────────────────────────────────

export const PLATFORM_LABEL = { pva: 'la PVA', micampus: 'MiCampus', public: 'el calendario', local: 'mikampus' } as const;

export type FailingSource = {
  platform: keyof typeof PLATFORM_LABEL;
  // When its data was last read well; null = never.
  lastSuccessAt: number | null;
};

export type DigestInput = {
  agenda: readonly AgendaItem[];
  changes: readonly Pick<Change, 'kind' | 'title' | 'courseLabel' | 'sinceYesterday'>[];
  failing: readonly FailingSource[];
  // Notices that went only to the in-app feed since the last digest.
  feedOnly: number;
};

export type Digest = {
  day: string; // YYYY-MM-DD
  title: string;
  lines: string[];
  // Nothing today and nothing new: the title alone says so.
  quiet: boolean;
};

function changePhrase(change: DigestInput['changes'][number]): string {
  const where = change.courseLabel ?? change.title;
  switch (change.kind) {
    case 'grade_new':
      return `nota nueva en ${change.title}`;
    case 'grade_changed':
      return `nota cambiada en ${change.title}`;
    case 'assignment_new':
      return `tarea nueva en ${where}`;
    case 'announcement':
      return `anuncio en ${where}`;
    case 'date_moved':
      return `una fecha movida en ${where}`;
    case 'schedule_changed':
      return `cambio de horario en ${change.title}`;
    case 'hold_added':
      return 'un trámite nuevo en MiCampus';
    case 'hold_removed':
      return 'un trámite menos en MiCampus';
  }
}

function staleLine(source: FailingSource, now: number): string {
  const name = PLATFORM_LABEL[source.platform];
  if (source.lastSuccessAt === null) return `No he podido leer ${name} todavía.`;
  const at = source.lastSuccessAt;
  const when = daysBetween(now, at) === 0 ? `de las ${clockLabel(at)}` : `${relativeDay(at, now) === 'ayer' ? 'de ayer' : `del ${dayLabel(at)}`}, ${clockLabel(at)}`;
  return sentence(`No pude leer ${name}: lo que dice de ${name} es ${when}`);
}

/**
 * The digest of `now`'s day, in the words of the mock ("Martes 19: 2 clases por
 * delante y 1 entrega"). Only what is still ahead counts; a change counts when
 * mikampus noticed it from 00:00 of yesterday on.
 */
export function buildDigest(input: DigestInput, now: number): Digest {
  const classes = input.agenda.filter((item) => item.kind === 'class' && !item.past);
  const due = input.agenda.filter((item) => item.kind === 'due' && !item.past);
  const fresh = input.changes.filter((change) => change.sinceYesterday);

  const counts = [
    classes.length ? `${plural(classes.length, 'clase', 'clases')} por delante` : null,
    due.length ? plural(due.length, 'entrega', 'entregas') : null,
  ].filter((part): part is string => part !== null);
  const head = capitalize(dayLabel(now));

  const lines: string[] = [];
  const today: string[] = [];
  if (classes.length) {
    today.push(sentence(listOf(classes.map((item) => `${item.title} a las ${clockLabel(Date.parse(item.at))}`))));
  }
  if (due.length === 1) {
    today.push(sentence(`${due[0].title} vence hoy, ${clockLabel(Date.parse(due[0].at))}`));
  } else if (due.length > 1) {
    today.push(sentence(`Vencen hoy: ${listOf(due.map((item) => `${item.title}, ${clockLabel(Date.parse(item.at))}`))}`));
  }
  if (today.length) lines.push(today.join(' '));
  if (fresh.length) lines.push(sentence(`Desde ayer: ${listOf(fresh.map(changePhrase), 4)}`));
  for (const source of input.failing) lines.push(staleLine(source, now));
  if (input.feedOnly > 0) lines.push(`Y ${plural(input.feedOnly, 'aviso más', 'avisos más')} en mikampus.`);

  const quiet = counts.length === 0 && fresh.length === 0;
  const title = quiet
    ? `${head}: nada para hoy y nada nuevo desde ayer`
    : counts.length
      ? `${head}: ${counts.join(' y ')}`
      : `${head}: nada para hoy`;
  return { day: localDayKey(now), title, lines, quiet };
}

// ── When the digest goes out ──────────────────────────────────────────────

export const DEFAULT_DIGEST_TIME = '07:00';
// A digest the laptop slept through still helps in the morning; after noon the
// day is underway and it is skipped, never piled up. An hour chosen after noon
// keeps two hours of grace instead.
export const LATE_UNTIL = '12:00';
export const LATE_GRACE_AFTER_NOON = 2 * HOUR;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export function isDigestTime(value: unknown): value is string {
  return typeof value === 'string' && TIME.test(value);
}

export type DigestDecision = 'send' | 'wait' | 'sent' | 'skip';

/**
 * Whether the digest goes out at `now`. `lastDay` is the day of the last one
 * that went out (it survives restarts). Before the hour: wait. From the hour
 * while it is still useful: send. Later: skip, and tomorrow starts over.
 */
export function digestDecision({ now, time, lastDay }: { now: number; time: string; lastDay: string | null }): DigestDecision {
  if (lastDay === localDayKey(now)) return 'sent';
  const slot = atLocalTime(now, isDigestTime(time) ? time : DEFAULT_DIGEST_TIME);
  if (slot === null || now < slot) return 'wait';
  const noon = atLocalTime(now, LATE_UNTIL) as number;
  const until = slot < noon ? noon : Math.min(slot + LATE_GRACE_AFTER_NOON, startOfLocalDay(now) + DAY);
  return now < until ? 'send' : 'skip';
}

// ── The three notices apart ───────────────────────────────────────────────

export const NOTICE_LEAD = 24 * HOUR;

export type QuizInput = {
  id: string;
  title: string;
  courseLabel: string | null;
  closesAt: number; // ms
  // null = mikampus does not know how many attempts it has: no notice.
  attempts: number | null;
};

export type PaymentInput = { dueAt: number | null }; // ms; null = date unknown

export type AppointmentInput = {
  termCode: string;
  startsAt: string; // YYYY-MM-DD, or an instant when MiCampus gives the hour
  precision: 'date' | 'datetime' | string;
} | null;

export type ApartNotice = { key: string; title: string; body: string; link: string };

function inLead(at: number, now: number): boolean {
  return now >= at - NOTICE_LEAD && now < at;
}

/**
 * The notices due at `now`. Each key carries the thing and its date, so a
 * notice goes once per thing and date and once more if the date moves; the
 * caller remembers the keys that went out. With only the day of the
 * appointment known, its two notices go out at the digest hour (the day before
 * and the day itself), never at midnight.
 */
export function apartNotices(
  {
    quizzes,
    payment,
    appointment,
    digestTime,
  }: { quizzes: readonly QuizInput[]; payment: PaymentInput; appointment: AppointmentInput; digestTime: string },
  now: number
): ApartNotice[] {
  const out: ApartNotice[] = [];
  for (const quiz of quizzes) {
    if (quiz.attempts !== 1 || !inLead(quiz.closesAt, now)) continue;
    out.push({
      key: `aviso:quiz:${quiz.id}:${quiz.closesAt}`,
      title: `${quiz.title} cierra ${relativeDay(quiz.closesAt, now)}, ${clockLabel(quiz.closesAt)}`,
      body: `Tiene un solo intento${quiz.courseLabel ? `, en ${quiz.courseLabel}` : ''}.`,
      link: '/hoy',
    });
  }
  if (payment.dueAt !== null && inLead(payment.dueAt, now)) {
    out.push({
      key: `aviso:pago:${payment.dueAt}`,
      title: `Un pago vence ${relativeDay(payment.dueAt, now)}`,
      body: `Vence ${relativeDay(payment.dueAt, now)}, ${clockLabel(payment.dueAt)}. El monto está en Dinero.`,
      link: '/dinero',
    });
  }
  if (appointment) {
    const hour = isDigestTime(digestTime) ? digestTime : DEFAULT_DIGEST_TIME;
    const dated = appointment.precision === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(appointment.startsAt);
    const opensAt = dated ? null : Date.parse(appointment.startsAt);
    const day = dated ? appointment.startsAt.slice(0, 10) : null;
    const base = `aviso:cita:${appointment.termCode}:${appointment.startsAt}`;
    if (dated && day) {
      const dayMs = startOfLocalDay(Date.parse(`${day}T12:00:00-04:00`));
      const before = atLocalTime(dayMs - DAY, hour) as number;
      const open = atLocalTime(dayMs, hour) as number;
      if (now >= before && now < dayMs) {
        out.push({ key: `${base}:antes`, title: 'Mañana abre tu cita de inscripción', body: `Abre el ${dayLabel(dayMs)}. MiCampus no dice la hora.`, link: '/inscripcion' });
      }
      if (now >= open && now < dayMs + DAY) {
        out.push({ key: `${base}:abre`, title: 'Hoy abre tu cita de inscripción', body: 'MiCampus no dice la hora: entra desde temprano.', link: '/inscripcion' });
      }
    } else if (opensAt !== null && Number.isFinite(opensAt)) {
      if (inLead(opensAt, now)) {
        out.push({ key: `${base}:antes`, title: `Tu cita de inscripción abre ${relativeDay(opensAt, now)}, ${clockLabel(opensAt)}`, body: 'Ten lista tu propuesta.', link: '/inscripcion' });
      }
      if (now >= opensAt && now < opensAt + 12 * HOUR) {
        out.push({ key: `${base}:abre`, title: 'Tu cita de inscripción ya abrió', body: `Abrió a las ${clockLabel(opensAt)}.`, link: '/inscripcion' });
      }
    }
  }
  return out;
}

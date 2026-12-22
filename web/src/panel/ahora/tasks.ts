import type { AgendaItem, Hoy, WeekItem } from '../hoy/api.ts';
import { longDate, shortDate } from '../format.ts';
import { clockOf, dayOf, daysApart } from './time.ts';

// The task Ahora puts first, and the rules around it. Pure: `now` and the
// answer of /api/panel/hoy come in.
//
// mikampus does not know how long a task takes, nor has anyone written its
// first step, so neither is invented: the first step is a plain one derived
// from the kind of task, and no estimate is shown.

export type Task = {
  key: string; // 'event:12', the id of the calendar event
  kind: 'due' | 'quiz' | 'rescue';
  title: string;
  courseLabel: string | null;
  /** The hour that counts: when it is due, or until when it can still be rescued. */
  at: string;
  url: string | null;
  firstStep: string;
  /** What the main key says it does. */
  keyLabel: string;
  dateChanged: boolean;
  /** Still not submitted. Marking it "Listo" in mikampus does not change that. */
  pending: true;
  minutesLeft: number;
};

// Text from the platforms is data: only a web link is ever offered as a link.
export function safeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function build(kind: Task['kind'], id: string, title: string, courseLabel: string | null, at: string, url: string | null, dateChanged: boolean, now: number): Task {
  const link = safeUrl(url);
  const noun = kind === 'quiz' ? 'el cuestionario' : 'la tarea';
  return {
    key: id,
    kind,
    title,
    courseLabel,
    at,
    url: link,
    firstStep: link ? `Abre ${noun} en la PVA` : `Busca ${noun} en la PVA`,
    keyLabel: link ? 'Abrir en la PVA' : 'Empezar',
    dateChanged,
    pending: true,
    minutesLeft: Math.ceil((Date.parse(at) - now) / 60_000),
  };
}

/**
 * Everything the student can still do, the soonest first: what is due later
 * today, this week and what can still be rescued. What was delivered, and what
 * is overdue with no way back, is not here.
 */
export function tasksFrom(hoy: Pick<Hoy, 'agenda' | 'week'>, now: number): Task[] {
  const found = new Map<string, Task>();
  const fromWeek = (item: WeekItem) => {
    // A payment or a procedure of MiCampus is not a task of the PVA to start.
    if (item.kind === 'lost' || item.kind === 'payment' || item.kind === 'procedure') return;
    found.set(item.id, build(item.kind, item.id, item.title, item.courseLabel, item.at, item.url, item.dateChanged, now));
  };
  for (const entry of hoy.agenda as AgendaItem[]) {
    if (entry.kind !== 'due' || entry.past) continue;
    found.set(entry.id, build('due', entry.id, entry.title, entry.courseLabel, entry.at, entry.url, false, now));
  }
  for (const day of hoy.week.days) day.items.forEach(fromWeek);
  hoy.week.rescue.forEach(fromWeek);
  return [...found.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.key.localeCompare(b.key));
}

/** `Taller 3 de Bases de datos II`: the title with its course, as the student names it. */
export function fullTitle(task: Pick<Task, 'title' | 'courseLabel'>): string {
  return task.courseLabel ? `${task.title} de ${task.courseLabel}` : task.title;
}

export const MAX_OTHERS = 3;

/** The task to show and the options of "Elegir otra", 3 at most. */
export function chooseTask(tasks: readonly Task[], chosenKey: string | null): { current: Task | null; others: Task[] } {
  const current = tasks.find((task) => task.key === chosenKey) ?? tasks[0] ?? null;
  return { current, others: tasks.filter((task) => task !== current).slice(0, MAX_OTHERS) };
}

/**
 * Done over what is left today. Something marked done that was not due today
 * counts on both sides; one that was due today counts once. No tasks today and
 * nothing done: no bar.
 */
export function progressToday(
  tasks: readonly Task[],
  doneToday: readonly { taskKey: string }[],
  today: string
): { done: number; total: number } | null {
  const done = new Set(doneToday.map((entry) => entry.taskKey));
  const left = tasks.filter((task) => dayOf(task.at) === today && !done.has(task.key)).length;
  const total = done.size + left;
  return total === 0 ? null : { done: done.size, total };
}

function dayWord(at: string, today: string): string {
  const day = dayOf(at);
  if (!day) return 'sin fecha';
  const apart = daysApart(today, day);
  if (apart === 0) return 'hoy';
  if (apart === 1) return 'mañana';
  return shortDate(day);
}

/** `Vence hoy a las 11:59 p. m.` */
export function whenLine(task: Task, today: string): string {
  const word = dayWord(task.at, today);
  const clock = clockOf(task.at);
  const lead = word === 'hoy' || word === 'mañana' ? word : `el ${word}`;
  if (task.kind === 'rescue') return `La aceptan hasta ${word}, ${clock}`;
  return `${task.kind === 'quiz' ? 'Cierra' : 'Vence'} ${lead} a las ${clock}`;
}

/** What is left of today's agenda, without what already passed and without the task shown above. */
export function afterNow(agenda: readonly AgendaItem[], shownKey: string | null): AgendaItem[] {
  return agenda.filter((entry) => !entry.past && entry.kind !== 'delivered' && entry.id !== shownKey);
}

/** `Enero de 2027 empieza el miércoles 6 de enero.`, or null inside a term. */
export function termAheadLine(ahead: Hoy['termAhead'] | undefined): string | null {
  return ahead ? `${ahead.label} empieza el ${longDate(ahead.startsOn)}.` : null;
}

// Hoy: one dominant "Lo próximo", the agenda of the day and this week by day.
// Pure: the rows and `now` come in, the answer goes out, all in Santo Domingo
// time. The board cards are built by cards.ts and joined by the API.
//
// What the data does not have stays null: the first step of a task, the length
// of a reading, the attempts of a quiz. The screen says it does not know.

import { DAY, MINUTE, atLocalTime, daysBetween, localDayKey, localParts, startOfLocalDay, toLocalIso, type Weekday } from './time.ts';

export type ClassInput = {
  id: string;
  courseCode: string | null;
  title: string;
  component: string | null;
  room: string | null;
  days: readonly string[]; // 'Mo'..'Su'
  start: string; // HH:MM
  end: string; // HH:MM
  // The dates the section meets between, `YYYY-MM-DD`; null = the whole term.
  startDate: string | null;
  endDate: string | null;
};

export type DeadlineInput = {
  id: string;
  title: string;
  courseLabel: string | null;
  module: string | null; // 'assign', 'quiz', ...
  dueAt: number; // ms
  cutoffAt: number | null; // ms; null = the PVA did not set one
  opensAt: number | null; // ms
  // null = mikampus never read the submission state; not the same as "not sent".
  submitted: boolean | null;
  submittedAt: number | null;
  url: string | null;
  // The date moved in the last 7 days (from the changes ledger).
  dateChanged: boolean;
};

export type NextItem = {
  kind: 'class' | 'deadline';
  id: string;
  title: string;
  courseLabel: string | null;
  room: string | null;
  startsAt: string;
  endsAt: string | null;
  ongoing: boolean;
  // To the start, or to the end when it is running now.
  minutesLeft: number;
  firstStep: null;
  url: string | null;
};

export type AgendaItem =
  | {
      kind: 'class';
      id: string;
      title: string;
      courseCode: string | null;
      component: string | null;
      room: string | null;
      at: string;
      endsAt: string;
      ongoing: boolean;
      past: boolean;
    }
  | {
      kind: 'due' | 'delivered';
      id: string;
      title: string;
      courseLabel: string | null;
      at: string;
      submittedAt: string | null;
      submitted: boolean | null;
      past: boolean;
      url: string | null;
    };

export type WeekItem = {
  kind: 'due' | 'quiz' | 'rescue' | 'lost';
  id: string;
  title: string;
  courseLabel: string | null;
  at: string; // when it is due, or until when it can be rescued
  dueAt: string;
  cutoffAt: string | null;
  opensAt: string | null;
  dateChanged: boolean;
  attempts: null;
  url: string | null;
};

export type WeekDay = { date: string; weekday: Weekday; daysFromToday: number; items: WeekItem[] };

// An overdue task is offered as rescue for this long when the PVA set no cutoff.
export const RESCUE_WINDOW_DAYS = 7;

function classesOn<T extends ClassInput>(classes: readonly T[], dayMs: number): { klass: T; at: number; endsAt: number }[] {
  const { weekday } = localParts(dayMs);
  const key = localDayKey(dayMs);
  const out: { klass: T; at: number; endsAt: number }[] = [];
  for (const klass of classes) {
    if (!klass.days.includes(weekday)) continue;
    if (klass.startDate && key < klass.startDate.slice(0, 10)) continue;
    if (klass.endDate && key > klass.endDate.slice(0, 10)) continue;
    const at = atLocalTime(dayMs, klass.start);
    const endsAt = atLocalTime(dayMs, klass.end);
    if (at === null || endsAt === null || endsAt <= at) continue;
    out.push({ klass, at, endsAt });
  }
  // Same minute: the earlier end first, then the id, so the order is stable.
  return out.sort((a, b) => a.at - b.at || a.endsAt - b.endsAt || a.klass.id.localeCompare(b.klass.id));
}

const pending = (deadline: DeadlineInput) => deadline.submitted !== true;

/**
 * The one thing that comes next. A class running now wins: it is what you are
 * in. Otherwise the earliest of the next class and the next pending deadline;
 * at the same minute the class goes first, because it takes the time.
 */
export function nextItem(classes: readonly ClassInput[], deadlines: readonly DeadlineInput[], now: number): NextItem | null {
  let klass: { klass: ClassInput; at: number; endsAt: number } | null = null;
  for (let offset = 0; offset <= 7 && !klass; offset += 1) {
    klass = classesOn(classes, startOfLocalDay(now) + offset * DAY).find((entry) => entry.endsAt > now) ?? null;
  }
  const due = deadlines.filter((d) => pending(d) && d.dueAt > now).sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id))[0];

  if (klass && (klass.at <= now || !due || klass.at <= due.dueAt)) {
    const ongoing = klass.at <= now;
    return {
      kind: 'class',
      id: klass.klass.id,
      title: klass.klass.title,
      courseLabel: klass.klass.courseCode,
      room: klass.klass.room,
      startsAt: toLocalIso(klass.at),
      endsAt: toLocalIso(klass.endsAt),
      ongoing,
      minutesLeft: Math.ceil(((ongoing ? klass.endsAt : klass.at) - now) / MINUTE),
      firstStep: null,
      url: null,
    };
  }
  if (!due) return null;
  return {
    kind: 'deadline',
    id: due.id,
    title: due.title,
    courseLabel: due.courseLabel,
    room: null,
    startsAt: toLocalIso(due.dueAt),
    endsAt: null,
    ongoing: false,
    minutesLeft: Math.ceil((due.dueAt - now) / MINUTE),
    firstStep: null,
    url: due.url,
  };
}

/** Today in clock order: classes, what is due and what was delivered. */
export function agendaOf(classes: readonly ClassInput[], deadlines: readonly DeadlineInput[], now: number): AgendaItem[] {
  const today = localDayKey(now);
  const items: (AgendaItem & { sortAt: number; rank: number })[] = [];
  for (const { klass, at, endsAt } of classesOn(classes, now)) {
    items.push({
      kind: 'class',
      id: klass.id,
      title: klass.title,
      courseCode: klass.courseCode,
      component: klass.component,
      room: klass.room,
      at: toLocalIso(at),
      endsAt: toLocalIso(endsAt),
      ongoing: at <= now && now < endsAt,
      past: endsAt <= now,
      sortAt: at,
      rank: 0,
    });
  }
  for (const deadline of deadlines) {
    if (localDayKey(deadline.dueAt) !== today) continue;
    items.push({
      kind: deadline.submitted === true ? 'delivered' : 'due',
      id: deadline.id,
      title: deadline.title,
      courseLabel: deadline.courseLabel,
      at: toLocalIso(deadline.dueAt),
      submittedAt: deadline.submittedAt === null ? null : toLocalIso(deadline.submittedAt),
      submitted: deadline.submitted,
      past: deadline.dueAt <= now,
      url: deadline.url,
      sortAt: deadline.dueAt,
      rank: 1,
    });
  }
  // Same minute: the class first (it takes time), then the deadline (a point).
  return items
    .sort((a, b) => a.sortAt - b.sortAt || a.rank - b.rank || a.id.localeCompare(b.id))
    .map(({ sortAt: _sortAt, rank: _rank, ...item }) => item as AgendaItem);
}

function weekItem(deadline: DeadlineInput, kind: WeekItem['kind'], at: number): WeekItem {
  return {
    kind,
    id: deadline.id,
    title: deadline.title,
    courseLabel: deadline.courseLabel,
    at: toLocalIso(at),
    dueAt: toLocalIso(deadline.dueAt),
    cutoffAt: deadline.cutoffAt === null ? null : toLocalIso(deadline.cutoffAt),
    opensAt: deadline.opensAt === null ? null : toLocalIso(deadline.opensAt),
    dateChanged: deadline.dateChanged,
    attempts: null,
    url: deadline.url,
  };
}

/**
 * The 6 days after today, each with what is due, plus what can still be rescued
 * and what was lost today. Lost leaves the list the next day and is never counted.
 */
export function weekOf(
  deadlines: readonly DeadlineInput[],
  now: number
): { days: WeekDay[]; rescue: WeekItem[]; lost: WeekItem[] } {
  const startToday = startOfLocalDay(now);
  const days: WeekDay[] = [];
  for (let offset = 1; offset <= 6; offset += 1) {
    const dayMs = startToday + offset * DAY;
    days.push({ date: localDayKey(dayMs), weekday: localParts(dayMs).weekday, daysFromToday: offset, items: [] });
  }
  const byDate = new Map(days.map((day) => [day.date, day]));
  const rescue: WeekItem[] = [];
  const lost: WeekItem[] = [];

  for (const deadline of [...deadlines].sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id))) {
    if (!pending(deadline)) continue;
    if (deadline.dueAt > now) {
      const day = byDate.get(localDayKey(deadline.dueAt));
      if (day) day.items.push(weekItem(deadline, deadline.module === 'quiz' ? 'quiz' : 'due', deadline.dueAt));
      continue;
    }
    // Overdue. Only a known "not submitted" can be rescued or lost: null means
    // mikampus never read the state, and telling someone they lost a task they
    // may have sent is the worst mistake this screen can make.
    if (deadline.submitted !== false) continue;
    if (deadline.cutoffAt !== null && deadline.cutoffAt <= now) {
      if (deadline.cutoffAt >= startToday) lost.push(weekItem(deadline, 'lost', deadline.cutoffAt));
      continue;
    }
    if (deadline.cutoffAt === null && daysBetween(deadline.dueAt, now) > RESCUE_WINDOW_DAYS) continue;
    const item = weekItem(deadline, 'rescue', deadline.cutoffAt ?? deadline.dueAt);
    const day = deadline.cutoffAt === null ? undefined : byDate.get(localDayKey(deadline.cutoffAt));
    if (day) day.items.push(item);
    else rescue.push(item);
  }
  // In clock order; at the same minute what can still be rescued goes first,
  // because it is the one about to be lost.
  const urgency = (item: WeekItem) => (item.kind === 'rescue' ? 0 : 1);
  for (const day of days) {
    day.items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || urgency(a) - urgency(b) || a.id.localeCompare(b.id));
  }
  return { days, rescue, lost };
}

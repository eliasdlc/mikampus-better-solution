// The student's clock. Every rule of the panel counts days and minutes in
// America/Santo_Domingo, whatever the machine's TZ says, so a laptop set to UTC
// or a test runner in another zone gives the same answer. Pure: `now` is always
// a parameter, never read here.
//
// Santo Domingo is UTC-4 all year (no daylight saving since 2000), so the
// offset is a constant. scripts/test-panel-time.mjs checks it against Intl so a
// future change in the zone database cannot slip past.

export const TIME_ZONE = 'America/Santo_Domingo';
export const UTC_OFFSET_MINUTES = -4 * 60;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const OFFSET_MS = UTC_OFFSET_MINUTES * MINUTE;

// Monday first, as the week of the university and of `meetings.ts`.
export const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type LocalParts = { year: number; month: number; day: number; minutes: number; weekday: Weekday };

/** The wall clock in Santo Domingo for an instant. */
export function localParts(ms: number): LocalParts {
  const shifted = new Date(ms + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    weekday: WEEKDAYS[(shifted.getUTCDay() + 6) % 7],
  };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM-DD` of the local day an instant falls on. */
export function localDayKey(ms: number): string {
  const { year, month, day } = localParts(ms);
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** The instant a local day starts (00:00 in Santo Domingo). */
export function startOfLocalDay(ms: number): number {
  return Math.floor((ms + OFFSET_MS) / DAY) * DAY - OFFSET_MS;
}

/** 00:00 of a `YYYY-MM-DD` day in Santo Domingo, or null when it does not parse. */
export function dayKeyToMs(key: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(key);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - OFFSET_MS;
  return Number.isNaN(ms) ? null : ms;
}

/** An `HH:MM` wall time on the local day of `dayMs`, as an instant. */
export function atLocalTime(dayMs: number, hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return startOfLocalDay(dayMs) + hours * HOUR + minutes * MINUTE;
}

/** Whole local days from today to the day of `ms`: 0 today, 1 tomorrow, -1 yesterday. */
export function daysBetween(now: number, ms: number): number {
  return Math.round((startOfLocalDay(ms) - startOfLocalDay(now)) / DAY);
}

/** The instant as ISO with the Santo Domingo offset, so the screen never guesses the zone. */
export function toLocalIso(ms: number): string {
  return `${new Date(ms + OFFSET_MS).toISOString().slice(0, 19)}-04:00`;
}

import { parseServerDate } from '../../lib/time.ts';
import { time } from '../format.ts';

// Time words for Ahora and Hoy. The API sends every instant as ISO with the
// Santo Domingo offset, so the wall clock is read from the string itself: it
// reads the same on a laptop set to any zone.

/** `2 h 10 min`, `45 min`, `1 día 1 h`, `2 días`. Never a negative time. */
export function duration(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return 'sin dato';
  if (minutes < 1) return 'menos de 1 min';
  const total = Math.round(minutes);
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  // Past two days the hours are noise; under that they still help.
  if (days >= 2) return `${days} días`;
  if (days === 1) return hours > 0 ? `1 día ${hours} h` : '1 día';
  if (hours > 0) return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  return `${mins} min`;
}

/** `11:59 p. m.` from an ISO date-time with the Santo Domingo offset. */
export function clockOf(iso: string | null | undefined): string {
  const match = iso ? /T(\d{2}:\d{2})/.exec(iso) : null;
  return match ? time(match[1]) : 'sin hora';
}

/** `2027-01-19` from the same ISO, or null. */
export function dayOf(iso: string | null | undefined): string | null {
  const match = iso ? /^(\d{4}-\d{2}-\d{2})/.exec(iso) : null;
  return match ? match[1] : null;
}

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
export function daysApart(from: string, to: string): number {
  const ms = (key: string) => Date.parse(`${key}T00:00:00Z`);
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

/**
 * When a source was last read, `1:48 p. m.`. The sync log keeps UTC with no
 * zone mark ("2027-01-19 17:48:00"), so it goes through the one rule that reads
 * it as UTC. Null when there is no reading.
 */
export function readAtLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const date = parseServerDate(raw);
  return Number.isNaN(date.getTime()) ? null : time(date);
}

/** `la 1:48 p. m.` or `las 11:05 a. m.`: the article that goes with an hour. */
export function atWords(clock: string): string {
  return /^1:/.test(clock) ? `la ${clock}` : `las ${clock}`;
}

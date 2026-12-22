import { sentence } from '../format.ts';

// A source the student turned off (Ajustes, Conexiones) says so with the same
// words everywhere: the board of Hoy and the pages that show its data. Pure.

/** The switch that turned a reading off, as the API names it in `source.paused`. */
export type Pause = { group: string; label: string };

/** The first of a page's sources that is turned off, or null. */
export function pausedSource<S extends { paused?: Pause }>(...sources: (S | null | undefined)[]): S | null {
  return sources.find((source) => source?.paused) ?? null;
}

/** `when` is the last reading (`hoy, 1:48 p. m.`); without it nothing is saved. */
export function pausedWords(when?: string): string {
  const what = when ? sentence(`Apagaste esta lectura; lo que ves es de ${when}`) : 'Apagaste esta lectura y no hay nada guardado.';
  return `${what} Se enciende en Ajustes, Conexiones.`;
}

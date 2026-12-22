import type { CredentialStore } from '../../lib/api.ts';
import { shortDate, time } from '../format.ts';
import type { CardPrefs, Grants, Reading, SyncSource } from './api.ts';

// The rules of Ajustes in words, pure, so each line can be tested: the state of
// each account, where the password lives, and the line each section shows in
// the index. The clock is always an argument; nothing here invents a date.

export type Account = 'pva' | 'micampus';

export type AccountState =
  /** Read and fine: the last reading. */
  | { kind: 'ok'; readAt: string }
  /** Never read yet. */
  | { kind: 'never' }
  /** The session is gone: signing in again is the way back (the orange key). */
  | { kind: 'expired'; readAt: string | null }
  /** The last readings failed for another reason: the old reading stays. */
  | { kind: 'failing'; readAt: string | null }
  /** Paused on purpose, not by the session: an enrollment has the priority. */
  | { kind: 'waiting'; readAt: string | null; why: string };

const SESSION_GONE = /sin sesión|no está vinculada|invalidtoken|rechazó ese usuario|no hay (contraseña|credencial)|login falló/i;

function latest(sources: readonly SyncSource[]): string | null {
  const stamps = sources.map((s) => s.lastSuccessAt).filter((s): s is string => Boolean(s));
  if (stamps.length === 0) return null;
  return stamps.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
}

/** One account from the sync state: its sources, and the hold that pauses it. */
export function accountState(sources: readonly SyncSource[], hold: string | null, account: Account): AccountState {
  const own = sources.filter((s) => (account === 'pva' ? s.needsPva : s.needsPortal) && s.relevant);
  const readAt = latest(own);
  if (hold && SESSION_GONE.test(hold)) return { kind: 'expired', readAt };
  if (hold) return { kind: 'waiting', readAt, why: hold };
  const failed = own.filter((s) => s.lastStatus === 'error');
  if (failed.some((s) => SESSION_GONE.test(s.error ?? ''))) return { kind: 'expired', readAt };
  if (failed.length > 0) return { kind: 'failing', readAt };
  return readAt ? { kind: 'ok', readAt } : { kind: 'never' };
}

/** `hoy, 1:48 p. m.`, `ayer, 9:05 a. m.` or `el vie 15 ene, 9:05 a. m.` */
export function whenRead(iso: string, now: Date): string {
  const at = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(at)) / 86_400_000);
  const clock = time(at);
  if (diff === 0) return `hoy, ${clock}`;
  if (diff === 1) return `ayer, ${clock}`;
  return `el ${shortDate(at)}, ${clock}`;
}

/** Ends a sentence once: `1:48 p. m.` already carries its period. */
export function sentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}

/** The state of an account in one line. `female` reads "Leída" for the PVA. */
export function accountLine(state: AccountState, now: Date, female: boolean): string {
  const read = female ? 'Leída' : 'Leído';
  const last = (at: string | null) => (at ? sentence(`Lo último es de ${whenRead(at, now)}`) : 'Todavía no hay nada leído.');
  switch (state.kind) {
    case 'ok':
      return sentence(`${read} ${whenRead(state.readAt, now)}`);
    case 'never':
      return `Todavía no ${female ? 'la' : 'lo'} he leído.`;
    case 'expired':
      return `Se cerró la sesión. ${last(state.readAt)}`;
    case 'failing':
      return `No pude ${female ? 'leerla' : 'leerlo'} las últimas veces. ${last(state.readAt)}`;
    case 'waiting':
      return `${sentence(`En pausa: ${state.why}`)} ${last(state.readAt)}`;
  }
}

/** Where the passwords of this laptop live, said as it is, and the command that moves them. */
export function passwordPlace(store: CredentialStore | null): { text: string; command: string | null } {
  if (!store) return { text: 'No sé dónde están tus contraseñas: el estado no lo dijo.', command: null };
  const state = store.keychain.state;
  const canMove = !['off', 'unsupported', 'unavailable'].includes(state);
  const why =
    state === 'off'
      ? 'porque mikampus corre con MIKAMPUS_KEYCHAIN=off'
      : state === 'unsupported'
        ? 'porque este sistema no tiene un llavero que mikampus sepa usar'
        : state === 'unavailable'
          ? 'porque en esta sesión no hay llavero'
          : state === 'locked'
            ? 'porque el llavero estaba bloqueado cuando las guardé'
            : state === 'timeout'
              ? 'porque el llavero no respondió a tiempo'
              : 'porque se guardaron antes de que mikampus usara el llavero';
  switch (store.store) {
    case 'keychain':
      return { text: 'Tus contraseñas viven en el llavero del sistema, no en mikampus.', command: null };
    case 'empty':
      return { text: 'No hay contraseñas guardadas en esta laptop.', command: null };
    case 'mixed':
      return {
        text: `Algunas contraseñas están en el llavero del sistema y otras en un archivo de esta laptop, ${why}.`,
        command: canMove ? 'mikampus llavero mover' : null,
      };
    case 'file':
      return {
        text: `Tus contraseñas están en un archivo de esta laptop, ${why}.`,
        command: canMove ? 'mikampus llavero mover' : null,
      };
  }
}

export type IndexLine = { text: string; asks: boolean };

/** Conexiones in the index: what asks for something comes first, in bold. */
export function connectionsLine(pva: AccountState | null, micampus: AccountState | null, reading: Reading | null): IndexLine {
  if (micampus?.kind === 'expired') return { text: 'Entra a MiCampus otra vez', asks: true };
  if (pva?.kind === 'expired') return { text: 'Entra a la PVA otra vez', asks: true };
  if (reading && !reading.teams.saved) return { text: 'Falta entrar a Teams y al correo', asks: true };
  const failing = [micampus?.kind === 'failing' && 'MiCampus', pva?.kind === 'failing' && 'la PVA'].filter(Boolean);
  if (failing.length) return { text: `No pude leer ${failing.join(' ni ')}`, asks: false };
  const waiting = [micampus?.kind === 'waiting' && 'MiCampus', pva?.kind === 'waiting' && 'la PVA'].filter(Boolean);
  if (waiting.length) return { text: `En pausa: ${waiting.join(' y ')}`, asks: false };
  // The PVA with its only group off is not something still to be read.
  const pvaOff = reading?.groups.some((g) => g.key === 'coursework' && !g.on) ?? false;
  const unread = [micampus?.kind === 'never' && 'MiCampus', pva?.kind === 'never' && !pvaOff && 'la PVA'].filter(Boolean);
  if (unread.length) return { text: `Todavía no he leído ${unread.join(' ni ')}`, asks: false };
  const off = reading?.groups.filter((g) => !g.on).length ?? 0;
  if (off === 1) return { text: 'Al día; 1 lectura apagada', asks: false };
  if (off > 1) return { text: `Al día; ${off} lecturas apagadas`, asks: false };
  if (!pva || !micampus) return { text: 'PVA, MiCampus, Teams y correo', asks: false };
  return { text: 'Todo al día', asks: false };
}

/** Tarjetas de Hoy in the index: `Las 4 a la vista` or `1 oculta, 3 a la vista`. */
export function cardsLine(prefs: CardPrefs | null): IndexLine {
  if (!prefs) return { text: 'Qué tarjetas ves en Hoy', asks: false };
  const shown = prefs.cards.filter((c) => c.visible).length;
  const hidden = prefs.cards.length - shown;
  if (hidden === 0) return { text: `Las ${shown} a la vista`, asks: false };
  if (shown === 0) return { text: 'Todas ocultas', asks: false };
  return { text: `${hidden} ${hidden === 1 ? 'oculta' : 'ocultas'}, ${shown} a la vista`, asks: false };
}

/** Agentes de IA in the index: how many grants write, the ones that expire. */
export function agentsLine(grants: Grants | null): IndexLine {
  if (!grants) return { text: 'Qué puede hacer cada agente', asks: false };
  const writes = grants.areas
    .filter((area) => area.kind === 'write')
    .reduce((sum, area) => sum + Object.values(area.grants).filter((g) => g.granted).length, 0);
  if (writes === 0) return { text: 'Ninguno puede escribir', asks: false };
  return { text: `${writes} ${writes === 1 ? 'permiso' : 'permisos'} para escribir`, asks: false };
}

/** Mis datos in the index: the last copy, or that today's is missing. */
export function dataLine(backup: { lastSuccessfulAt: string | null; due: boolean } | null, now: Date): IndexLine {
  if (!backup) return { text: 'Copias, exportar y borrar', asks: false };
  if (!backup.lastSuccessfulAt) return { text: 'Todavía no hay ninguna copia', asks: true };
  if (backup.due) return { text: `Falta la copia de hoy; la última, ${whenRead(backup.lastSuccessfulAt, now)}`, asks: true };
  return { text: `Última copia ${whenRead(backup.lastSuccessfulAt, now)}`, asks: false };
}

/** A size on disk: `214 MB`, `48 KB`, `0 B`. Decimal units, as the system shows them. */
export function bytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return 'sin dato';
  if (n < 1000) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

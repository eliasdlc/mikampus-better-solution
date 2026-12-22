import { relativeThenExact, sentence, shortDate, time } from '../../format.ts';
import type { IndexLine } from '../status.ts';
import type { Area, ConnectionKey, LogEntry, Permissions } from './api.ts';

// Agentes de IA in words, pure: what each row says about a grant, the state of
// a connection, the state of what writes and the line of the index. The page
// controls a trust boundary, so a sentence here only says what the gate
// (src/shared/permissions.ts) and the record can back.

export const CONNECTION_TITLES: Record<ConnectionKey, string> = {
  laptop: 'Agente en esta laptop',
  connector: 'Conector de claude.ai',
};

export const CONNECTION_PLACES: Record<ConnectionKey, string> = {
  laptop: 'en esta laptop',
  connector: 'por el conector',
};

// What each writing area allows on each connection, said before the student
// grants it. scripts/test-panel-agentes-rules.mjs holds the tools behind each
// phrase and fails when one is added or removed.
export const ALLOWS: Record<ConnectionKey, Record<string, string>> = {
  laptop: {
    pva_write: 'Guarda y entrega tareas, y responde en foros',
    micampus_write: 'Llena tu carrito, inscribe, da de baja y actualiza tus datos',
  },
  connector: {
    pva_write: 'Entrega tareas, escribe en foros y a tus profesores, y marca avisos como leídos',
    micampus_write: 'Cambia tu carrito, inscribe, da de baja y vigila cupos',
    calendar_reminders: 'Hoy solo elige qué avisos de la PVA te llegan; no toca tu calendario',
  },
};

// Payments has no tool of its own yet: what it opens today, exactly.
const PAYMENTS: Record<ConnectionKey, string> = {
  laptop: 'Hoy solo abre el texto de tus retenciones',
  connector: 'Hoy solo abre el texto de tus retenciones y actualizar tu cuenta',
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `hoy`, `ayer` or `dom 17 ene`. */
export function dayWord(iso: string, now: Date): string {
  const at = new Date(iso);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((day(now) - day(at)) / 86_400_000);
  return diff === 0 ? 'hoy' : diff === 1 ? 'ayer' : shortDate(at);
}

/** The same line with "1:32 p. m." kept together when it wraps. */
export const unbroken = (text: string) => text.replace(/(\d) ([ap])\. m\./g, '$1 $2. m.');

export const moment =(iso: string, now: Date) => `${dayWord(iso, now)}, ${time(new Date(iso))}`;

// ── Connections ─────────────────────────────────────────────────────────────

/**
 * connected  it has called and holds a permission.
 * cut        it has called and holds none: every call is refused.
 * never      no call of its in the record (90 days).
 */
export type ConnectionState = 'connected' | 'cut' | 'never';

// A grant the page draws: a reading area with nothing behind it (Correo y
// Teams today) opens nothing, so holding only that is holding none.
const drawn = (area: Area, key: ConnectionKey) => area.grants[key].acts || area.kind === 'write';

export function connectionState(data: Permissions, key: ConnectionKey): ConnectionState {
  if (!data.connections.find((c) => c.key === key)?.lastCallAt) return 'never';
  return data.areas.some((area) => area.grants[key].granted && drawn(area, key)) ? 'connected' : 'cut';
}

/** Which connection the page opens on: the last one that called, or this laptop. */
export function firstConnection(data: Permissions): ConnectionKey {
  const called = data.connections.filter((c) => c.lastCallAt).sort((a, b) => Date.parse(b.lastCallAt!) - Date.parse(a.lastCallAt!));
  return called[0]?.key ?? 'laptop';
}

// ── Areas ───────────────────────────────────────────────────────────────────

/** What this page revoked and can still give back: `connection:area` and when. */
export type Revoked = ReadonlyMap<string, string>;
export const revokedKey = (connection: ConnectionKey, area: string) => `${connection}:${area}`;

export type AreaRow = {
  key: string;
  label: string;
  kind: 'read' | 'write';
  state: 'granted' | 'revoked' | 'denied';
  meta: string;
};

function useLine({ usedAt, usedToday }: Area['grants'][ConnectionKey], now: Date): string {
  if (usedToday > 0) return `Hoy, ${usedToday} ${usedToday === 1 ? 'vez' : 'veces'}`;
  return usedAt ? capital(dayWord(usedAt, now)) : 'Sin uso registrado';
}

function expiryLine(expiresAt: string, now: Date): string {
  const at = new Date(expiresAt);
  return sentence(dayWord(expiresAt, now) === 'hoy' ? `Vence hoy, ${time(at)}` : `Vence ${relativeThenExact(at, now)}`);
}

function deniedLine(area: Area, connection: ConnectionKey, now: Date): string {
  const grant = area.grants[connection];
  const before = grant.refusedAt
    ? `Lo pidió ${dayWord(grant.refusedAt, now)} y no pudo`
    : grant.state === 'expired'
      ? 'Su permiso venció'
      : grant.state === 'unreadable'
        ? 'El permiso guardado no se puede leer'
        : null;
  const allows =
    area.kind === 'write'
      ? `${ALLOWS[connection][area.key] ?? 'Escribe'}; vence a los 7 días`
      : area.key === 'payments'
        ? PAYMENTS[connection]
        : 'Solo lee; no vence';
  return before ? `${before}. ${allows}.` : `${allows}.`;
}

/**
 * The rows of one connection. An area whose grant changes nothing on this
 * connection is left out, unless it is granted: then it can be taken back. What
 * was just revoked stays in its section, so "Deshacer" is where "Revocar" was.
 */
export function areaRows(data: Permissions, connection: ConnectionKey, revoked: Revoked, now: Date) {
  const rows: AreaRow[] = [];
  for (const area of data.areas) {
    const grant = area.grants[connection];
    const revokedAt = grant.granted ? undefined : revoked.get(revokedKey(connection, area.key));
    if (!grant.acts && !(area.kind === 'write' && (grant.granted || revokedAt))) continue;
    const base = { key: area.key, label: area.label, kind: area.kind };
    if (grant.granted) {
      const meta =
        area.kind === 'read'
          ? useLine(grant, now)
          : `${sentence(ALLOWS[connection][area.key] ?? 'Hoy no hace nada')} ${grant.expiresAt ? expiryLine(grant.expiresAt, now) : ''}`.trim();
      rows.push({ ...base, state: 'granted', meta });
    } else if (revokedAt) {
      const done = area.kind === 'write' ? ' Lo que ya hizo no se deshace.' : '';
      rows.push({ ...base, state: 'revoked', meta: `${sentence(`Revocado ${moment(revokedAt, now)}`)}${done}` });
    } else {
      rows.push({ ...base, state: 'denied', meta: deniedLine(area, connection, now) });
    }
  }
  const held = rows.filter((row) => row.state !== 'denied');
  return {
    writes: held.filter((row) => row.kind === 'write'),
    reads: held.filter((row) => row.kind === 'read'),
    denied: rows.filter((row) => row.state === 'denied'),
  };
}

// ── Siempre decides tú ──────────────────────────────────────────────────────

/**
 * The state of what writes on one connection, in one line. Two switches are out
 * of sight from here (`--allow-actions` on the laptop, the write token of the
 * connector), so the line never promises that writing works.
 */
export function writingLine(data: Permissions, connection: ConnectionKey): { text: string; needsPhone: boolean } {
  const canWrite = data.areas.some((area) => area.kind === 'write' && area.grants[connection].acts && area.grants[connection].granted);
  const noPhone = connection === 'laptop' && data.phones === 0;
  if (!canWrite) {
    return noPhone
      ? { text: 'Ahora no puede escribir: no tiene permiso, y falta un teléfono que reciba el código para confirmar.', needsPhone: true }
      : { text: 'Ahora no puede escribir: no tiene permiso.', needsPhone: false };
  }
  if (noPhone) return { text: 'Tiene permiso y todavía no puede escribir: falta un teléfono que reciba el código para confirmar.', needsPhone: true };
  return connection === 'laptop'
    ? { text: 'Cada cambio pide un código que llega a tu teléfono. El agente tiene que haber arrancado con --allow-actions.', needsPhone: false }
    : { text: 'Por el conector confirmas en la conversación: mikampus no manda un código ni puede comprobar que el sí fue tuyo.', needsPhone: false };
}

// ── Lo que hizo ─────────────────────────────────────────────────────────────

/** `hoy, 9:18 a. m. y 1:32 p. m.`; more than two read as a range. */
export function timesLine(entry: Pick<LogEntry, 'at' | 'count' | 'times'>, now: Date): string {
  const last = time(new Date(entry.at));
  const day = dayWord(entry.at, now);
  if (entry.count < 2 || entry.times.length < 2) return `${day}, ${last}`;
  // The record sends at most ten times: with more, the first one is not known.
  if (entry.times.length < entry.count) return `${day}, la última a las ${last}`.replace('a las 1:', 'a la 1:');
  const first = time(new Date(entry.times[0]));
  if (first === last) return `${day}, ${last}`;
  return entry.count === 2 ? `${day}, ${first} y ${last}` : `${day}, de ${first} a ${last}`;
}

/** The entries that lead to a "Permitir": the newest refusal of each area still denied. */
export function askedFor(entries: readonly LogEntry[], data: Permissions | undefined): Set<number> {
  const ids = new Set<number>();
  const seen = new Set<string>();
  for (const { id, refused, connection, area: key } of entries) {
    if (!refused || !connection || !key || !data) continue;
    const grant = data.areas.find((area) => area.key === key)?.grants[connection];
    const pair = revokedKey(connection, key);
    if (!grant || grant.granted || !grant.acts || seen.has(pair)) continue;
    seen.add(pair);
    ids.add(id);
  }
  return ids;
}

// ── Index ───────────────────────────────────────────────────────────────────

/** `1 conectado; 1 permiso para escribir`, from the same list the page draws. */
export function agentsLine(data: Permissions | null): IndexLine {
  if (!data) return { text: 'Qué puede hacer cada agente', asks: false };
  const keys = data.connections.map((c) => c.key);
  const connected = keys.filter((key) => connectionState(data, key) === 'connected').length;
  const writes = data.areas
    .filter((area) => area.kind === 'write')
    .reduce((sum, area) => sum + keys.filter((key) => area.grants[key].granted).length, 0);
  const who = connected === 0 ? 'Ninguno conectado' : `${connected} ${connected === 1 ? 'conectado' : 'conectados'}`;
  if (writes > 0) return { text: `${who}; ${writes} ${writes === 1 ? 'permiso' : 'permisos'} para escribir`, asks: false };
  if (connected === 0) return { text: who, asks: false };
  return { text: `${who}; ${connected === 1 ? 'solo lee' : 'solo leen'}`, asks: false };
}

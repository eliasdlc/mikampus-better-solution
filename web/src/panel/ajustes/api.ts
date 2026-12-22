import { z } from 'zod';
import { getJSON, send } from '../../lib/api.ts';

// What Ajustes reads besides /api/status, /api/account/erase-preview and the
// other calls of lib/api.ts: the reading switches, the cards of Hoy, the sync
// state of each source and the agents' grants, each only as far as a line of
// Ajustes needs it.

const readingSchema = z.object({
  groups: z.array(
    z.object({
      key: z.enum(['schedule', 'coursework', 'payments']),
      label: z.string(),
      from: z.string(),
      on: z.boolean(),
      alsoStops: z.array(z.string()),
    })
  ),
  teams: z.object({ saved: z.boolean(), savedAt: z.string().nullable() }),
});
export type Reading = z.infer<typeof readingSchema>;
export type ReadingGroupKey = Reading['groups'][number]['key'];

export async function fetchReading(): Promise<Reading> {
  return readingSchema.parse(await getJSON('/api/reading'));
}

export async function setReading(group: ReadingGroupKey, on: boolean): Promise<Reading> {
  return readingSchema.parse(await send('/api/reading', 'PUT', { group, on }));
}

export const CARD_KEYS = ['dinero', 'inscripcion', 'tramites', 'notas'] as const;
export type CardKey = (typeof CARD_KEYS)[number];

const cardsSchema = z.object({ cards: z.array(z.object({ key: z.enum(CARD_KEYS), visible: z.boolean() })) });
export type CardPrefs = z.infer<typeof cardsSchema>;

export async function fetchCards(): Promise<CardPrefs> {
  return cardsSchema.parse(await getJSON('/api/panel/tarjetas'));
}

export async function setCardVisible(key: CardKey, visible: boolean): Promise<CardPrefs> {
  return cardsSchema.parse(await send('/api/panel/tarjetas', 'PUT', { visible: { [key]: visible } }));
}

// The sync state, narrowed to what Conexiones says per account.
const sourceSchema = z.object({
  key: z.string(),
  label: z.string(),
  needsPortal: z.boolean(),
  needsPva: z.boolean().default(false),
  relevant: z.boolean(),
  lastSuccessAt: z.string().nullable(),
  lastStatus: z.string().nullable(),
  error: z.string().nullable(),
});
const syncSchema = z.object({
  hold: z.string().nullable(),
  pvaHold: z.string().nullable().default(null),
  interval: z.object({ ms: z.number(), defaultMs: z.number(), minMs: z.number(), maxMs: z.number() }),
  sources: z.array(sourceSchema),
});
export type SyncSnapshot = z.infer<typeof syncSchema>;
export type SyncSource = z.infer<typeof sourceSchema>;

export async function fetchSync(): Promise<SyncSnapshot> {
  return syncSchema.parse(await getJSON('/api/sync'));
}

// The agents' grants (src/permissions.js), for the line of the index only.
const grantsSchema = z.object({
  areas: z.array(
    z.object({
      kind: z.string(),
      grants: z.record(z.string(), z.object({ granted: z.boolean() })),
    })
  ),
});
export type Grants = z.infer<typeof grantsSchema>;

export async function fetchGrants(): Promise<Grants> {
  return grantsSchema.parse(await getJSON('/api/agentes/permisos'));
}

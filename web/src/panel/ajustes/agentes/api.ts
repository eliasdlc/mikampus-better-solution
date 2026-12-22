import { z } from 'zod';
import { getJSON, send } from '../../../lib/api.ts';

// What Agentes de IA reads and changes (src/permissionsApi.js). Every change
// answers with the whole list again, so the page shows what the server kept and
// never what it hoped for.

const connectionKey = z.enum(['laptop', 'connector']);
export type ConnectionKey = z.infer<typeof connectionKey>;

const grantSchema = z.object({
  granted: z.boolean(),
  expiresAt: z.string().nullable(),
  // granted, missing, expired or unreadable.
  state: z.string(),
  // Whether granting it changes anything on this connection today.
  acts: z.boolean(),
  usedAt: z.string().nullable(),
  usedToday: z.number(),
  refusedAt: z.string().nullable(),
});
export type Grant = z.infer<typeof grantSchema>;

const permissionsSchema = z.object({
  connections: z.array(z.object({ key: connectionKey, lastCallAt: z.string().nullable(), command: z.string().nullable() })),
  areas: z.array(
    z.object({
      key: z.string(),
      kind: z.enum(['read', 'write']),
      label: z.string(),
      grants: z.object({ laptop: grantSchema, connector: grantSchema }),
    })
  ),
  // Devices that can receive the confirmation code.
  phones: z.number(),
});
export type Permissions = z.infer<typeof permissionsSchema>;
export type Area = Permissions['areas'][number];

const entrySchema = z.object({
  id: z.number(),
  at: z.string(),
  what: z.enum(['call', 'write', 'granted', 'revoked', 'expired']),
  connection: connectionKey.nullable(),
  area: z.string().nullable(),
  refused: z.boolean(),
  count: z.number(),
  times: z.array(z.string()),
  sentence: z.string(),
  note: z.string().nullable(),
});
export type LogEntry = z.infer<typeof entrySchema>;

const logSchema = z.object({ entries: z.array(entrySchema), next: z.string().nullable() });
export type LogPage = z.infer<typeof logSchema>;

export const PERMISSIONS_KEY = ['agentes', 'permisos'] as const;
export const LOG_KEY = ['agentes', 'registro'] as const;

const BASE = '/api/agentes/permisos';

export async function fetchPermissions(): Promise<Permissions> {
  return permissionsSchema.parse(await getJSON(BASE));
}

export async function grantArea(connection: ConnectionKey, area: string): Promise<Permissions> {
  return permissionsSchema.parse(await send(`${BASE}/${connection}/${area}`, 'PUT'));
}

export async function revokeArea(connection: ConnectionKey, area: string): Promise<Permissions> {
  return permissionsSchema.parse(await send(`${BASE}/${connection}/${area}`, 'DELETE'));
}

/** Puts back the grant that was revoked, with the expiry it had. */
export async function undoRevoke(connection: ConnectionKey, area: string): Promise<Permissions> {
  return permissionsSchema.parse(await send(`${BASE}/${connection}/${area}/deshacer`, 'POST'));
}

const disconnectedSchema = permissionsSchema.extend({ revoked: z.array(z.string()) });

export async function disconnect(connection: ConnectionKey): Promise<z.infer<typeof disconnectedSchema>> {
  return disconnectedSchema.parse(await send(`${BASE}/${connection}`, 'DELETE'));
}

const FIRST_PAGE = 6;
const NEXT_PAGE = 20;

export async function fetchLog(before: string | null): Promise<LogPage> {
  const query = before ? `limit=${NEXT_PAGE}&before=${encodeURIComponent(before)}` : `limit=${FIRST_PAGE}`;
  return logSchema.parse(await getJSON(`/api/agentes/registro?${query}`));
}

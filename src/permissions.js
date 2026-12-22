import { listAgentLog, noteAgentEvent, recordAgentEvent, settleExpiredGrants } from './agentLog.js';
import { db } from './db.js';
import { TIME_ZONE } from './shared/panel/time.ts';
import {
  AREAS,
  CONNECTIONS,
  CONNECTION_LABELS,
  decideCall,
  expiryFor,
  isAreaKey,
  isConnection,
  judgeGrant,
  toolsOfArea,
} from './shared/permissions.ts';

// The student's side of the agent permissions: list, grant and revoke. Only
// the web API behind the session and CSRF guard (src/permissionsApi.js) and the
// CLI (`mikampus permisos`) call this. No MCP tool and no agent token reaches
// it; the MCP process only reads the table, with its read-only connection
// (src/mcp/permissions.js).

function permissionError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validate(connection, area) {
  if (!isConnection(connection)) {
    throw permissionError(`Conexión desconocida: ${connection}. Las que hay: ${CONNECTIONS.join(', ')}.`);
  }
  if (!isAreaKey(area)) {
    throw permissionError(`Área desconocida: ${area}. Las que hay: ${AREAS.map((entry) => entry.key).join(', ')}.`);
  }
}

function rowsOf(userId) {
  return db.prepare('SELECT connection, area, granted_at, expires_at FROM agent_grant WHERE user_id = ?').all(userId);
}

/**
 * Judges a call that reached the agent through the write lane
 * (src/writeLane.js), with the same rule as the MCP gate.
 */
export function checkLaneCall(userId, { connection, name, args = {}, now = Date.now() }) {
  const readGrant = (from, area) =>
    db
      .prepare('SELECT connection, area, granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = ? AND area = ?')
      .get(userId, from, area);
  return decideCall({ connection, name, args, now, readGrant });
}

/** Every area for every connection, with its tools and whether it is granted now. */
export function listPermissions(userId, { now = Date.now() } = {}) {
  const rows = rowsOf(userId);
  const rowFor = (connection, area) => rows.find((row) => row.connection === connection && row.area === area) ?? null;
  return {
    connections: CONNECTIONS.map((key) => ({ key, label: CONNECTION_LABELS[key] })),
    areas: AREAS.map((area) => {
      const tools = toolsOfArea(area.key);
      return {
        key: area.key,
        kind: area.kind,
        label: area.label,
        expires: area.kind === 'write',
        tools,
        note: tools.length === 0 ? 'Todavía ninguna herramienta usa esta área.' : null,
        grants: Object.fromEntries(
          CONNECTIONS.map((connection) => {
            const row = rowFor(connection, area.key);
            const verdict = judgeGrant(row, area.key, connection, now);
            return [
              connection,
              {
                granted: verdict.granted,
                grantedAt: verdict.granted && typeof row?.granted_at === 'number' ? new Date(row.granted_at).toISOString() : null,
                expiresAt: verdict.granted && verdict.expiresAt != null ? new Date(verdict.expiresAt).toISOString() : null,
                state: verdict.granted ? 'granted' : verdict.reason,
              },
            ];
          })
        ),
      };
    }),
  };
}

/** Grants one area to one connection. Granting a writing area again renews its 7 days. */
export function grantPermission(userId, connection, area, { now = Date.now(), actor = 'app' } = {}) {
  validate(connection, area);
  // Both or neither: a permission nobody can see being given is not given.
  db.exec('BEGIN IMMEDIATE');
  try {
    settleExpiredGrants(userId, now);
    db.prepare(
      `INSERT INTO agent_grant (user_id, connection, area, granted_at, expires_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, connection, area) DO UPDATE SET granted_at = excluded.granted_at, expires_at = excluded.expires_at`
    ).run(userId, connection, area, now, expiryFor(area, now));
    recordAgentEvent(userId, { what: 'granted', connection, area, outcome: 'done', actor }, { now });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return listPermissions(userId, { now });
}

// ── `mikampus permisos` ─────────────────────────────────────────────────────
// The CLI door, for a machine with no browser (agentbox). Returns the lines to
// print, so it is tested without spawning the CLI.

export const PERMISSIONS_USAGE =
  'Uso: mikampus permisos [ver] | mikampus permisos dar <conexión> <área> | mikampus permisos quitar <conexión> <área> | mikampus permisos registro [conexión] [--rechazos]. Conexiones: laptop, connector.';

function stateText(grant) {
  if (grant.granted) return grant.expiresAt ? `sí, vence ${grant.expiresAt}` : 'sí';
  if (grant.state === 'expired') return 'no (venció)';
  if (grant.state === 'unreadable') return 'no (no se pudo leer)';
  return 'no';
}

export function formatPermissions(list) {
  const lines = [];
  for (const kind of ['read', 'write']) {
    lines.push(kind === 'read' ? 'Leer (no vence):' : 'Escribir (vence a los 7 días):');
    for (const area of list.areas.filter((entry) => entry.kind === kind)) {
      const grants = list.connections.map((connection) => `${connection.key}: ${stateText(area.grants[connection.key])}`).join('; ');
      lines.push(`  ${area.key}  ${area.label}. ${grants}.`);
      lines.push(`    ${area.tools.length ? `Herramientas: ${area.tools.join(', ')}` : area.note}`);
    }
  }
  return lines;
}

const whenText = new Intl.DateTimeFormat('es-DO', { timeZone: TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' });

// `mikampus permisos registro [laptop|connector] [--rechazos]`: the last page
// of what each agent did, newest first.
function runLogCommand(args, { userId, now }) {
  const refused = args.includes('--rechazos');
  const [connection = null, ...rest] = args.filter((arg) => arg !== '--rechazos');
  if (rest.length) return { ok: false, lines: [PERMISSIONS_USAGE] };
  try {
    const { entries } = listAgentLog(userId, { connection, refused, now });
    if (!entries.length) return { ok: true, lines: ['Todavía no hay nada en el registro.'] };
    return {
      ok: true,
      lines: entries.map((entry) => {
        const from = entry.connection ? CONNECTION_LABELS[entry.connection] : 'sin conexión conocida';
        return `${whenText.format(new Date(entry.at))}, ${from}: ${entry.sentence}${entry.note ? ` ${entry.note}` : ''}`;
      }),
    };
  } catch (error) {
    return { ok: false, lines: [error.message] };
  }
}

export function runPermissionsCommand(args, { userId, now = Date.now() } = {}) {
  const [verb = 'ver', connection, area] = args;
  if (verb === 'registro' || verb === 'log') return runLogCommand(args.slice(1), { userId, now });
  if (verb === 'ver'|| verb === 'list') return { ok: true, lines: formatPermissions(listPermissions(userId, { now })) };
  const grant = verb === 'dar' || verb === 'grant';
  const revoke = verb === 'quitar' || verb === 'revoke';
  if ((!grant && !revoke) || !connection || !area) return { ok: false, lines: [PERMISSIONS_USAGE] };
  try {
    const change = grant ? grantPermission : revokePermission;
    const list = change(userId, connection, area, { now, actor: 'cli' });
    const entry = list.areas.find((item) => item.key === area);
    const state = entry.grants[connection];
    const line = grant
      ? `Permiso dado: ${entry.label} (${area}) para ${connection}${state.expiresAt ? `, vence ${state.expiresAt}` : ', no vence'}.`
      : `Permiso quitado: ${entry.label} (${area}) para ${connection}. Rige desde la próxima llamada del agente.`;
    return { ok: true, lines: [line] };
  } catch (error) {
    return { ok: false, lines: [error.message] };
  }
}

/** Revokes one area from one connection. Immediate: the MCP checks on every call. */
export function revokePermission(userId, connection, area, { now = Date.now(), actor = 'app' } = {}) {
  validate(connection, area);
  try {
    settleExpiredGrants(userId, now);
  } catch {
    // Taking a permission back never waits for the record.
  }
  const { changes } = db.prepare('DELETE FROM agent_grant WHERE user_id = ? AND connection = ? AND area = ?').run(userId, connection, area);
  if (changes) noteAgentEvent(userId, { what: 'revoked', connection, area, outcome: 'done', actor }, { now });
  return listPermissions(userId, { now });
}

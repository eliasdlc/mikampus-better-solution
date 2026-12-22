import { db } from './db.js';
import {
  AGENT_LOG_INSERT,
  AGENT_LOG_RETENTION_MS,
  CONNECTIONS,
  CONNECTION_LABELS,
  agentLogValues,
  foldAgentLog,
  isConnection,
} from './shared/permissions.ts';

// The agent's side of the record of what each AI agent did (table agent_log).
// The MCP process adds its own rows with a connection that can only insert
// (src/mcp/recorder.js). Here the agent adds what only it knows (a grant, a
// write that went out) and the student reads it, in the app or in the CLI. No
// MCP tool and no agent token reaches this module.

export const MAX_PAGE = 100;

/** Adds one row. Throws when it cannot. */
export function recordAgentEvent(userId, row, { now = Date.now() } = {}) {
  db.prepare(AGENT_LOG_INSERT).run(...agentLogValues({ at: now, ...row, userId }));
}

/** Throws when a row could not be added now. It adds none. */
export function assertRecordable(userId, row, { now = Date.now() } = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    recordAgentEvent(userId, row, { now });
  } finally {
    db.exec('ROLLBACK');
  }
}

/** Adds one row for what already happened: a missing row does not undo it. */
export function noteAgentEvent(userId, row, options) {
  try {
    recordAgentEvent(userId, row, options);
  } catch (error) {
    console.error(`[registro] no se pudo anotar: ${error.message}`);
  }
}

/**
 * Nothing runs when a grant expires, so its row is written the next time
 * someone looks or changes that permission, dated when it expired. Once.
 */
export function settleExpiredGrants(userId, now = Date.now()) {
  db.prepare(
    `INSERT OR IGNORE INTO agent_log (user_id, at, what, connection, area, outcome)
     SELECT g.user_id, g.expires_at, 'expired', g.connection, g.area, 'done' FROM agent_grant g
     WHERE g.user_id = ? AND typeof(g.expires_at) = 'integer' AND g.expires_at <= ? AND g.expires_at > ?
       AND NOT EXISTS (
         SELECT 1 FROM agent_log l
         WHERE l.user_id = g.user_id AND l.what = 'expired' AND l.connection = g.connection AND l.area = g.area AND l.at = g.expires_at
       )`
  ).run(userId, now, Date.now() - AGENT_LOG_RETENTION_MS);
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

/**
 * The record as the student reads it (foldAgentLog), newest first.
 * `before` is the `next` of the previous page.
 */
export function listAgentLog(userId, { connection = null, refused = false, limit = 50, before = null, now = Date.now() } = {}) {
  if (connection !== null && !isConnection(connection)) {
    throw badRequest(`Conexión desconocida. Las que hay: ${CONNECTIONS.join(', ')}.`);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) throw badRequest(`limit va de 1 a ${MAX_PAGE}.`);
  const cursor = before === null ? null : /^(\d{1,16}):(\d{1,16})$/.exec(before);
  if (before !== null && !cursor) throw badRequest('before no es una página de este registro.');

  settleExpiredGrants(userId, now);
  const rows = db
    .prepare(
      `SELECT id, at, what, connection, tool, action, area, outcome, reason, phase, actor FROM agent_log
       WHERE user_id = ? AND at >= ? AND (? IS NULL OR connection = ?) ORDER BY at, id`
    )
    .all(userId, now - AGENT_LOG_RETENTION_MS, connection, connection);
  const [at, id] = cursor ? [Number(cursor[1]), Number(cursor[2])] : [Infinity, Infinity];
  const all = foldAgentLog(rows).filter((entry) => (!refused || entry.refused) && (entry.at < at || (entry.at === at && entry.id < id)));
  const page = all.slice(0, limit);
  const last = page.at(-1);
  return {
    connections: CONNECTIONS.map((key) => ({ key, label: CONNECTION_LABELS[key] })),
    entries: page.map((entry) => ({
      ...entry,
      at: new Date(entry.at).toISOString(),
      times: entry.times.map((time) => new Date(time).toISOString()),
    })),
    next: all.length > page.length ? `${last.at}:${last.id}` : null,
  };
}

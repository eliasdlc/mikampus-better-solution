import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { listAgentLog, recordAgentEvent } from './agentLog.js';
import { db } from './db.js';
import { defaultDataDir } from './paths.js';
import { grantPermission, listPermissions, revokePermission } from './permissions.js';
import { startOfLocalDay } from './shared/panel/time.ts';
import { AGENT_LOG_RETENTION_MS, areaActsOn, isAreaKey, isConnection, judgeGrant } from './shared/permissions.ts';
import { configured as pushConfigured, subscriptionsFor } from './webpush.js';

// The student's door to the agent permissions:
//
//   GET    /api/agentes/permisos                       every area, per connection
//   PUT    /api/agentes/permisos/:connection/:area     grant (renews a writing area)
//   DELETE /api/agentes/permisos/:connection/:area     revoke, immediate
//   DELETE /api/agentes/permisos/:connection           disconnect: revoke all of it
//   POST   /api/agentes/permisos/:connection/:area/deshacer
//                                                      undo a revoke, with its old expiry
//
// and to the record of what each agent did, which nobody can edit:
//
//   GET    /api/agentes/registro?connection=&refused=1&limit=&before=
//
// src/server.js mounts both after `auth.localRequestGuard` and
// `auth.authMiddleware`, so every call carries the web session cookie, and PUT
// and DELETE the CSRF token. An agent reaches neither: the MCP process holds
// the agent token, which these routers refuse outright, and the write lane
// (`/api/agente`, singular) is a different mount with no route here.

export const AGENT_TOKEN_HEADER = 'x-mikampus-agent-token';

function refuseAgents(req, res, next) {
  if (req.headers[AGENT_TOKEN_HEADER] !== undefined) {
    return res.status(403).json({ error: 'Los permisos y el registro de los agentes son solo del estudiante, nunca de un agente.' });
  }
  next();
}

function reply(res, run) {
  try {
    res.json(run());
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message });
  }
}

// ── What Ajustes says next to each grant ────────────────────────────────────

const iso = (at) => (at == null ? null : new Date(at).toISOString());

/**
 * What the record knows about each grant (agent_log, 90 days): the last call
 * that used it, how many today, and the last one refused for lack of it.
 */
function usesOf(userId, now) {
  const uses = new Map();
  const rows = db
    .prepare(
      `SELECT connection, area,
         MAX(CASE WHEN outcome = 'allowed' THEN at END) AS usedAt,
         SUM(outcome = 'allowed' AND at >= ?) AS usedToday,
         MAX(CASE WHEN outcome = 'refused' AND reason IN ('missing','revoked','expired','unreadable') THEN at END) AS refusedAt
       FROM agent_log
       WHERE user_id = ? AND what = 'call' AND connection IS NOT NULL AND area IS NOT NULL AND at BETWEEN ? AND ?
       GROUP BY connection, area`
    )
    .all(startOfLocalDay(now), userId, now - AGENT_LOG_RETENTION_MS, now);
  for (const row of rows) uses.set(`${row.connection}:${row.area}`, row);
  return uses;
}

const quoted = (value) => (/^[\w@%+=:,./\\-]+$/.test(value) ? value : `"${value}"`);

/** The line that connects a client of this laptop, with the path of this copy of mikampus. */
export function connectCommand(env = process.env) {
  const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mcp', 'stdio.js');
  const own = defaultDataDir(process.platform, { ...env, MIKAMPUS_DATA_DIR: undefined });
  const elsewhere = env.MIKAMPUS_DATA_DIR && path.resolve(env.MIKAMPUS_DATA_DIR) !== own;
  const data = elsewhere ? ` -e ${quoted(`MIKAMPUS_DATA_DIR=${env.MIKAMPUS_DATA_DIR}`)}` : '';
  return `claude mcp add${data} -s user mikampus -- node ${quoted(entry)}`;
}

/**
 * The list of src/permissions.js plus what the page says beside it: when each
 * connection last called (null: never, in what the record keeps), whether an
 * area acts on it today, its use, and how many devices can get the code of the
 * action lane. Since when a connection exists is not here: nothing records it.
 */
function describePermissions(userId, now) {
  const list = listPermissions(userId, { now });
  const uses = usesOf(userId, now);
  const lastCall = db.prepare("SELECT MAX(at) AS at FROM agent_log WHERE user_id = ? AND what = 'call' AND connection = ? AND at BETWEEN ? AND ?");
  return {
    ...list,
    connections: list.connections.map((entry) => ({
      ...entry,
      lastCallAt: iso(lastCall.get(userId, entry.key, now - AGENT_LOG_RETENTION_MS, now).at),
      command: entry.key === 'laptop' ? connectCommand() : null,
    })),
    areas: list.areas.map((area) => ({
      ...area,
      grants: Object.fromEntries(
        Object.entries(area.grants).map(([connection, grant]) => {
          const use = uses.get(`${connection}:${area.key}`);
          return [
            connection,
            {
              ...grant,
              acts: areaActsOn(area.key, connection),
              usedAt: iso(use?.usedAt),
              usedToday: use?.usedToday ?? 0,
              refusedAt: iso(use?.refusedAt),
            },
          ];
        })
      ),
    })),
    phones: pushConfigured ? subscriptionsFor(userId).length : 0,
  };
}

// ── Undoing a revoke ────────────────────────────────────────────────────────
// A revoke through this router keeps the row it deleted, in memory, and the
// undo writes that same row: its old dates, never a new 7 days. It only works
// while that revoke is the last thing that happened to the grant in the record,
// so a later change here or in the terminal, or erasing the data, ends it.

const undoKey = (userId, connection, area) => `${userId}:${connection}:${area}`;

function readGrantRow(userId, connection, area) {
  return db
    .prepare('SELECT connection, area, granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = ? AND area = ?')
    .get(userId, connection, area);
}

function revokeKeeping(undos, userId, connection, area, now) {
  const row = readGrantRow(userId, connection, area);
  revokePermission(userId, connection, area, { now });
  if (!row) return; // Nothing was taken back, so an earlier undo still stands.
  const key = undoKey(userId, connection, area);
  if (judgeGrant(row, area, connection, now).granted) undos.set(key, { row, revokedAt: now });
  else undos.delete(key);
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function disconnect(undos, userId, connection, now) {
  if (!isConnection(connection)) throw badRequest('Conexión desconocida.');
  const held = listPermissions(userId, { now }).areas.filter((area) => area.grants[connection].granted).map((area) => area.key);
  for (const area of held) revokeKeeping(undos, userId, connection, area, now);
  return { ...describePermissions(userId, now), revoked: held };
}

function undoRevoke(undos, userId, connection, area, now) {
  if (!isConnection(connection) || !isAreaKey(area)) throw badRequest('Conexión o área desconocida.');
  const refuse = (message) => Object.assign(new Error(message), { status: 409 });
  const key = undoKey(userId, connection, area);
  const kept = undos.get(key);
  undos.delete(key);
  db.exec('BEGIN IMMEDIATE');
  try {
    const last = db
      .prepare("SELECT what, at FROM agent_log WHERE user_id = ? AND connection = ? AND area = ? AND what IN ('granted','revoked') ORDER BY id DESC LIMIT 1")
      .get(userId, connection, area);
    if (!kept || last?.what !== 'revoked' || last.at !== kept.revokedAt || readGrantRow(userId, connection, area)) {
      throw refuse('Ya no hay nada que deshacer: ese permiso cambió después.');
    }
    const { granted_at: grantedAt, expires_at: expiresAt } = kept.row;
    if (!judgeGrant(kept.row, area, connection, now).granted) throw refuse('Ese permiso ya venció. Puedes darlo de nuevo.');
    db.prepare('INSERT INTO agent_grant (user_id, connection, area, granted_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
      userId, connection, area, grantedAt, expiresAt
    );
    recordAgentEvent(userId, { what: 'granted', connection, area, outcome: 'done', actor: 'app' }, { now });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return describePermissions(userId, now);
}

export function createPermissionsRouter({ clock = Date.now } = {}) {
  const router = express.Router();
  const undos = new Map();
  router.use(refuseAgents);
  router.get('/', (req, res) => reply(res, () => describePermissions(req.userId, clock())));
  router.put('/:connection/:area', (req, res) =>
    reply(res, () => {
      const now = clock();
      grantPermission(req.userId, req.params.connection, req.params.area, { now });
      return describePermissions(req.userId, now);
    })
  );
  router.delete('/:connection/:area', (req, res) =>
    reply(res, () => {
      const now = clock();
      revokeKeeping(undos, req.userId, req.params.connection, req.params.area, now);
      return describePermissions(req.userId, now);
    })
  );
  router.delete('/:connection', (req, res) => reply(res, () => disconnect(undos, req.userId, req.params.connection, clock())));
  router.post('/:connection/:area/deshacer', (req, res) =>
    reply(res, () => undoRevoke(undos, req.userId, req.params.connection, req.params.area, clock()))
  );
  return router;
}

const REFUSED = { 1: true, true: true, 0: false, false: false };

export function createAgentLogRouter({ clock = Date.now } = {}) {
  const router = express.Router();
  router.use(refuseAgents);
  router.get('/', (req, res) =>
    reply(res, () => {
      const { connection, refused = '0', limit, before } = req.query;
      if (typeof refused !== 'string' || !Object.hasOwn(REFUSED, refused)) {
        throw Object.assign(new Error('refused es 1 o 0.'), { status: 400 });
      }
      return listAgentLog(req.userId, {
        connection: connection === undefined ? null : String(connection),
        refused: REFUSED[refused],
        limit: limit === undefined ? undefined : Number(limit),
        before: before === undefined ? null : String(before),
        now: clock(),
      });
    })
  );
  return router;
}

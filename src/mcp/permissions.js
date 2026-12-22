import { readDb } from './db.js';
import { recordCall } from './recorder.js';
import { createScope } from './scope.js';
import { NOT_RECORDED, areaOf, areasForCall, decideCall, isConnection, judgeGrant, loggedCall } from '../shared/permissions.ts';

// The gate: the one place where every MCP tool call is checked against the
// student's grants (src/shared/permissions.ts). src/mcp/server.js wraps every
// registered handler with checkToolCall, in all three lanes, so a tool cannot
// be registered without passing here.
//
// It runs on every call, never once per session: a revoke in Ajustes or with
// `mikampus permisos` is refused on the very next call. It reads agent_grant
// with the read-only connection of this process; the table is deliberately
// absent from the read allowlist (src/mcp/allowlist.js), so no tool can read
// or list it, and nothing in this process can write it.
//
// Every verdict leaves its row in the record of what each agent did
// (src/mcp/recorder.js). Without that row a writing tool does not run; a
// reading tool does.

const LOCAL_USER_ID = 1;

function readGrant(connection, area) {
  return readDb()
    .prepare('SELECT connection, area, granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = ? AND area = ?')
    .get(LOCAL_USER_ID, connection, area);
}

// Revoking deletes the grant, so the record is what tells a permission the
// student took back from one they never gave.
function wasRevoked(connection, area) {
  try {
    const last = readDb()
      .prepare(
        "SELECT what FROM agent_log WHERE user_id = ? AND connection = ? AND area = ? AND what IN ('granted','revoked') ORDER BY id DESC LIMIT 1"
      )
      .get(LOCAL_USER_ID, connection, area);
    return last?.what === 'revoked';
  } catch {
    return false;
  }
}

/**
 * The pieces a call may answer with (src/mcp/scope.js), from the grants of its
 * connection as they are now. Anything that cannot be read is left out.
 */
export function scopeFor(connection, now = Date.now()) {
  const known = new Map();
  return createScope((area) => {
    if (!known.has(area)) {
      let granted = false;
      try {
        granted = isConnection(connection) && judgeGrant(readGrant(connection, area), area, connection, now).granted;
      } catch {
        granted = false;
      }
      known.set(area, granted);
    }
    return known.get(area);
  });
}

export { areasForCall };

function reasonToRecord(verdict, connection, tool) {
  if (verdict.allowed) return null;
  if (verdict.reason === 'no_area' && !tool) return 'unknown_tool';
  return verdict.reason === 'missing' && wasRevoked(connection, verdict.area) ? 'revoked' : verdict.reason;
}

/** Checks one call and records it. Fails closed: see decideCall in src/shared/permissions.ts. */
export function checkToolCall({ connection, name, args = {}, now = Date.now(), lookups = {} }) {
  const verdict = decideCall({ connection, name, args, now, lookups, readGrant });
  const call = loggedCall(name, args ?? {}, lookups);
  const recorded = recordCall({
    ...call,
    at: now,
    what: 'call',
    connection,
    area: verdict.allowed ? verdict.areas[0] : verdict.area,
    outcome: verdict.allowed ? 'allowed' : 'refused',
    reason: reasonToRecord(verdict, connection, call.tool),
  });
  if (recorded || !verdict.allowed) return verdict;
  const area = verdict.areas.find((key) => areaOf(key).kind === 'write');
  return area ? { allowed: false, area, reason: 'not_recorded', message: NOT_RECORDED } : verdict;
}

/**
 * Records a call that never reached the gate, because the server answered it
 * first: a tool this connection does not have, or arguments it does not take.
 */
export function recordUnreachedCall({ connection, name, reason, now = Date.now() }) {
  const { tool, phase } = loggedCall(String(name), {});
  recordCall({
    at: now,
    what: 'call',
    connection,
    tool,
    phase: reason === 'invalid_args' ? null : phase,
    outcome: 'refused',
    reason: tool ? reason : 'unknown_tool',
  });
}

/** Records how a write of the action lane ended (src/mcp/actions.js). */
export function recordWrite({ connection, tool, action, area, ok, now = Date.now() }) {
  recordCall({ at: now, what: 'write', connection, tool, action, area, phase: 'execute', outcome: ok === true ? 'done' : ok === false ? 'failed' : 'unknown' });
}

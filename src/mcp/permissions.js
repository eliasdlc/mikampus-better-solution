import { readDb } from './db.js';
import { createScope } from './scope.js';
import { areasForCall, decideCall, isConnection, judgeGrant } from '../shared/permissions.ts';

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
// The record of what each agent did hangs from onDecision: every verdict,
// allowed or refused, goes through it.

const LOCAL_USER_ID = 1;

let decisionListener = null;

/** Hook for the activity record: receives every verdict of the gate. */
export function onDecision(listener) {
  decisionListener = typeof listener === 'function' ? listener : null;
}

function readGrant(connection, area) {
  return readDb()
    .prepare('SELECT connection, area, granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = ? AND area = ?')
    .get(LOCAL_USER_ID, connection, area);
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

/** Checks one call. Fails closed: see decideCall in src/shared/permissions.ts. */
export function checkToolCall({ connection, name, args = {}, now = Date.now(), lookups = {} }) {
  const verdict = decideCall({ connection, name, args, now, lookups, readGrant });
  if (decisionListener) {
    try {
      decisionListener({ connection: connection ?? null, tool: name, at: now, ...verdict });
    } catch {
      // The record never decides a call.
    }
  }
  return verdict;
}

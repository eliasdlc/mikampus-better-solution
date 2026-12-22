import { readDb } from './db.js';
import { createScope } from './scope.js';
import {
  ACTION_KIND_AREAS,
  CATALOG_AREA,
  SYNC_SOURCE_AREAS,
  TOOL_AREAS,
  isAreaKey,
  isConnection,
  judgeGrant,
  refusalMessage,
} from '../shared/permissions.ts';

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

// A call whose arguments cannot be placed in an area, with the reason to give.
class UnplacedCall extends Error {}

/**
 * The areas one call needs. Its tool's area, plus what its arguments reach:
 * the sources sync_now refreshes, the ticket kind of the action lane. Returns
 * null when the call cannot be placed in an area, which the gate refuses.
 */
export function areasForCall(name, args = {}, { ticketKind = () => null } = {}) {
  const home = TOOL_AREAS[name];
  if (!home) return null;
  if (name === 'sync_now') {
    const areas = new Set([home]);
    for (const key of Array.isArray(args.datasets) ? args.datasets : []) {
      const area = SYNC_SOURCE_AREAS[key];
      if (!area) throw new UnplacedCall(`La fuente ${key} no existe o no tiene un área de permisos, así que no se ejecutó nada. Las que hay: ${Object.keys(SYNC_SOURCE_AREAS).join(', ')}.`);
      areas.add(area);
    }
    if (Array.isArray(args.catalog) && args.catalog.length) areas.add(CATALOG_AREA);
    return [...areas];
  }
  if (name === 'propose_action') {
    const area = ACTION_KIND_AREAS[args.payload?.kind];
    return area ? [area] : null;
  }
  if (name === 'confirm_action' || name === 'cancel_action') {
    const kind = ticketKind(args.ticketId);
    // A ticket that does not exist is not this gate's to judge: the lane
    // answers it. Without a kind, the tool's own area decides.
    if (kind == null) return [home];
    const area = ACTION_KIND_AREAS[kind];
    return area ? [area] : null;
  }
  return [home];
}

/**
 * Checks one call. Fails closed: an unknown connection, a tool or source with
 * no area, a missing, expired or unreadable grant, or a database that cannot be
 * read is a refusal with its message.
 */
export function checkToolCall({ connection, name, args = {}, now = Date.now(), lookups = {} }) {
  let verdict;
  if (!isConnection(connection)) {
    verdict = {
      allowed: false,
      area: null,
      message: 'Esta conexión de mikampus no dice si es la de la laptop o la del conector, así que no se ejecutó nada.',
    };
  } else {
    let areas = null;
    let unplaced = null;
    try {
      areas = areasForCall(name, args ?? {}, lookups);
    } catch (error) {
      unplaced = error instanceof UnplacedCall ? error.message : null;
      areas = null;
    }
    if (!areas || !areas.every(isAreaKey)) {
      verdict = { allowed: false, area: null, message: unplaced ?? refusalMessage(name, connection, 'no_area') };
    } else {
      verdict = { allowed: true, areas };
      for (const area of areas) {
        let judged;
        try {
          judged = judgeGrant(readGrant(connection, area), area, connection, now);
        } catch {
          judged = { granted: false, reason: 'unreadable' };
        }
        if (!judged.granted) {
          verdict = { allowed: false, area, message: refusalMessage(area, connection, judged.reason) };
          break;
        }
      }
    }
  }
  if (decisionListener) {
    try {
      decisionListener({ connection: connection ?? null, tool: name, at: now, ...verdict });
    } catch {
      // The record never decides a call.
    }
  }
  return verdict;
}

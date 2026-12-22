import fs from 'node:fs';
import { constants, DatabaseSync } from 'node:sqlite';
import { dataPaths } from '../paths.js';
import { AGENT_LOG_INSERT, agentLogValues } from '../shared/permissions.ts';

// The one thing the MCP process writes for the record of what each agent did.
//
// Reading keeps its own read-only connection (src/mcp/db.js). This one can only
// insert into agent_log: SQLite asks the authorizer below about every table,
// column and function of a statement, and anything it does not name is denied.
// It cannot read the record back, change it or delete it, except for the
// retention trigger of the table, which runs inside the insert.
//
// The handle never leaves this module. On a Node without setAuthorizer (before
// 24.10) there is no such lock, and the prepared insert below is the only
// statement anyone can run through it.

const LOCAL_USER_ID = 1;
// Same wait as the agent (src/db.js). With 250 ms, three clients on a loaded
// laptop lost 12 rows in 600.
const BUSY_TIMEOUT_MS = 2000;
const RETENTION_TRIGGER = 'agent_log_retention';
const FUNCTIONS = new Set(['length', 'glob', 'typeof', 'unixepoch']);

let handle = null;
let insert = null;
let closed = false;

function authorize(action, first, second, database, trigger) {
  const { SQLITE_OK, SQLITE_DENY, SQLITE_INSERT, SQLITE_READ, SQLITE_DELETE, SQLITE_FUNCTION } = constants;
  if (action === SQLITE_INSERT && first === 'agent_log') return SQLITE_OK;
  if (action === SQLITE_FUNCTION && FUNCTIONS.has(second)) return SQLITE_OK;
  if (trigger === RETENTION_TRIGGER && (action === SQLITE_READ || action === SQLITE_DELETE) && first === 'agent_log') return SQLITE_OK;
  return SQLITE_DENY;
}

function open() {
  const file = dataPaths().db;
  // Opening would create it, and a missing database is not this module's to make.
  if (!fs.existsSync(file)) throw new Error('No hay base de mikampus');
  handle = new DatabaseSync(file, { timeout: BUSY_TIMEOUT_MS });
  // In WAL this is safe against corruption and spares a disk flush per call.
  handle.exec('PRAGMA synchronous = NORMAL');
  closed = typeof handle.setAuthorizer === 'function';
  if (closed) handle.setAuthorizer(authorize);
  insert = handle.prepare(AGENT_LOG_INSERT);
}

export function closeRecorder() {
  try {
    handle?.close();
  } catch {
    // Already closed.
  }
  handle = null;
  insert = null;
}

/** Adds one row. False when it could not: the gate decides what that stops. */
export function recordCall(row) {
  try {
    if (!insert) open();
    insert.run(...agentLogValues({ ...row, userId: LOCAL_USER_ID }));
    return true;
  } catch {
    // The next call opens again: the table may exist by then.
    closeRecorder();
    return false;
  }
}

// Only for the tests: what the connection answers to any other statement.
export function attemptRecorderSql(sql) {
  if (!handle) open();
  handle.exec(sql);
}

/** Whether SQLite itself closes everything but the insert. */
export function recorderIsClosed() {
  if (!handle) open();
  return closed;
}

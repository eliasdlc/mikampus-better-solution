import { SOURCE_DESCRIPTORS } from './shared/sourceHealth.ts';

const UTC_DAY = /^\d{4}-\d{2}-\d{2}/;

/**
 * What the database knows about each sync source, ready for `assessSources`.
 * `query(sql, params, aliases)` returns rows, so the agent (src/db.js) and the
 * read-only lane of the MCP (src/mcp/db.js) run the same SQL, each through its
 * own connection.
 */
export function readSourceFacts(query, userId) {
  const states = new Map(
    query(
      `SELECT ss.source_key AS key, ss.last_success_at AS lastSuccessAt, ss.last_status AS lastStatus
       FROM sync_sources ss WHERE ss.user_id = ?`,
      [userId],
      { ss: 'sync_sources' }
    ).map((row) => [row.key, row])
  );
  return SOURCE_DESCRIPTORS.map((source) => {
    const state = states.get(source.key);
    const [logged] = query(
      `SELECT sl.finished_at AS finishedAt FROM sync_log sl
       WHERE sl.kind = ? AND sl.status = 'ok' AND (sl.user_id IS NULL OR sl.user_id = ?)
       ORDER BY sl.finished_at DESC LIMIT 1`,
      [source.key, userId],
      { sl: 'sync_log' }
    );
    const lastSuccessAt = logged?.finishedAt ?? state?.lastSuccessAt ?? null;
    // The two stamp formats share the date prefix, so this bound is safe for
    // both; assessSources drops what is older than the exact instant.
    const since = lastSuccessAt?.match(UTC_DAY)?.[0] ?? '';
    const failures = query(
      `SELECT sl.finished_at AS finishedAt, sl.detail FROM sync_log sl
       WHERE sl.kind = ? AND sl.status = 'error' AND (sl.user_id IS NULL OR sl.user_id = ?) AND sl.finished_at >= ?
       ORDER BY sl.finished_at DESC LIMIT 200`,
      [source.key, userId, since],
      { sl: 'sync_log' }
    );
    return {
      ...source,
      lastSuccessAt,
      lastStatus: state?.lastStatus ?? null,
      failedAt: failures.map((row) => row.finishedAt),
      lastError: failures[0]?.detail ?? null,
    };
  });
}

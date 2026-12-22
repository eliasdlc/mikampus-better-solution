import { db } from './db.js';
import { readMetaJson, writeMetaJson } from './appMeta.js';
import { readSourceFacts } from './sourceFacts.js';
import { assessSources, planHealthNotice, sourceProblems } from './shared/sourceHealth.ts';

// What was already told lives in the database, so restarting the agent does not
// repeat a notice.
const incidentsKey = (userId) => `sync.healthIncidents.${userId}`;

function assess(userId, now) {
  return assessSources(
    readSourceFacts((sql, params) => db.prepare(sql).all(...params), userId),
    now
  );
}

/** The stale or failing sources, for a status output. Never notifies. */
export function readSourceProblems(userId, { now = Date.now() } = {}) {
  return sourceProblems(assess(userId, now), now);
}

/** Tells the student about new incidents and forgets the ones that ended. */
export function checkSourceHealth(userId, { now = Date.now(), emit }) {
  const key = incidentsKey(userId);
  const before = readMetaJson(key, {});
  const { notice, open } = planHealthNotice(assess(userId, now), before, now);
  if (notice) emit({ type: 'notice', userId, link: '/ajustes', ...notice });
  if (JSON.stringify(open) !== JSON.stringify(before)) writeMetaJson(key, open);
  return notice;
}

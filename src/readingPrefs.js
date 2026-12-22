// "Lo que mikampus lee" (Ajustes, Conexiones): the student turns off a group of
// sources and the orchestrator never reads them, not even with `force`. What was
// read before stays, and its card says it is paused, not failing.
//
// The choice lives in app_meta, which backup, restore and erase already cover.
// Only the groups that are off are stored, so a group added later starts on.
//
// This module does not import the orchestrator: the orchestrator imports it to
// skip a source, and the router loads the source list when it answers.
import express from 'express';
import fs from 'node:fs';
import { readMetaJson, writeMetaJson } from './appMeta.js';
import { teamsStatePath } from './teams/session.js';

const META_KEY = 'reading.off';

/**
 * The switches. `match` picks the orchestrator sources of each group. Mail and
 * Teams are not here: no orchestrator source reads them today, and a switch
 * that changes nothing is not offered.
 */
export const READING_GROUPS = [
  { key: 'schedule', label: 'Horario y clases', from: 'MiCampus', match: (source) => source.key === 'mySchedule' },
  { key: 'coursework', label: 'Tareas, cuestionarios y notas', from: 'la PVA', match: (source) => Boolean(source.needsPva) },
  // `account` and `evaluations` wait for their first live reading outside the
  // registry (UNVERIFIED_SOURCES); they belong here from the day they join it.
  { key: 'payments', label: 'Pagos y trámites', from: 'MiCampus', match: (source) => ['account', 'evaluations', 'holds'].includes(source.key) },
];

export function groupSourceKeys(group, sources) {
  return sources.filter((source) => group.match(source)).map((source) => source.key);
}

export function readReadingOff() {
  const stored = readMetaJson(META_KEY, []);
  const known = new Set(READING_GROUPS.map((group) => group.key));
  return new Set(Array.isArray(stored) ? stored.filter((key) => known.has(key)) : []);
}

export function setReadingGroup(key, on) {
  if (!READING_GROUPS.some((group) => group.key === key)) throw new Error(`Ese grupo de lectura no existe: ${key}`);
  if (typeof on !== 'boolean') throw new Error('Encendido es sí o no');
  const off = readReadingOff();
  if (on) off.delete(key);
  else off.add(key);
  writeMetaJson(META_KEY, [...off]);
  return off;
}

// Every source that needs `roots`, directly or through another source.
function dependentsOf(roots, sources) {
  const found = new Set(roots);
  let grew = true;
  while (grew) {
    grew = false;
    for (const source of sources) {
      if (found.has(source.key)) continue;
      if (source.dependsOn.some((key) => found.has(key))) {
        found.add(source.key);
        grew = true;
      }
    }
  }
  return found;
}

/**
 * Source key to the group that stops it: the sources of the groups that are off
 * and every source that depends on one of them, because reading those against
 * data that no longer updates gives a number that looks new and is not.
 */
export function pausedSources(sources, off = readReadingOff(), groups = READING_GROUPS) {
  const paused = new Map();
  for (const group of groups) {
    if (!off.has(group.key)) continue;
    for (const key of dependentsOf(groupSourceKeys(group, sources), sources)) {
      if (!paused.has(key)) paused.set(key, { group: group.key, label: group.label });
    }
  }
  return paused;
}

/**
 * What else stops when this group is turned off, named before the switch moves:
 * another group by its label, a source outside every group by its own.
 */
export function alsoStops(group, sources, groups = READING_GROUPS) {
  const own = new Set(groupSourceKeys(group, sources));
  const names = [];
  for (const key of dependentsOf(own, sources)) {
    if (own.has(key)) continue;
    const source = sources.find((candidate) => candidate.key === key);
    const owner = groups.find((other) => other.key !== group.key && other.match(source));
    const name = owner ? owner.label : source.label;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

export function readingOverview(sources) {
  const off = readReadingOff();
  return READING_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    from: group.from,
    on: !off.has(group.key),
    alsoStops: alsoStops(group, sources),
  }));
}

// What is known of the Teams session without opening it: whether one is saved
// and when it was written. When it expires is not known, so it is not said.
function teamsFacts() {
  try {
    const stat = fs.statSync(teamsStatePath());
    return stat.size > 0 ? { saved: true, savedAt: stat.mtime.toISOString() } : { saved: false, savedAt: null };
  } catch {
    return { saved: false, savedAt: null };
  }
}

/** Mounted on /api/reading behind the guard, the session and CSRF of every /api route. */
export function createReadingRouter() {
  const router = express.Router();
  const answer = async () => {
    const { SOURCES } = await import('./syncOrchestrator.js');
    return { groups: readingOverview(SOURCES), teams: teamsFacts() };
  };

  router.get('/', async (req, res) => {
    try {
      res.json(await answer());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/', async (req, res) => {
    try {
      setReadingGroup(req.body?.group, req.body?.on);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    try {
      res.json(await answer());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

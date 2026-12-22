import { getJSON, send } from '../../lib/api.ts';
import type { DoneItem, PendingItem } from '../../../../src/shared/panel/procedures.ts';
import type { Pause } from '../ui/paused.ts';

// The answer of GET /api/panel/tramites (src/panelApi.js, rules in
// src/shared/panel/procedures.ts). Every time is ISO with the Santo Domingo
// offset. A `null` is something mikampus does not know.

export type { DoneItem, PendingItem };

export type SourceRead = {
  key: string;
  platform: string;
  status: 'ok' | 'stale' | 'failing' | 'never_synced' | 'not_applicable';
  lastSuccessAt: string | null;
  /** The student turned this reading off in Ajustes. */
  paused?: Pause;
} | null;

export type TramitesPage = {
  generatedAt: string;
  sources: { holds: SourceRead; evaluations: SourceRead };
  /** `known: false` while the evaluation has no reading: `sin_verificar` (switched off) or `sin_lectura`. */
  evaluations: { known: true } | { known: false; reason: 'sin_verificar' | 'sin_lectura'; message?: string };
  pending: PendingItem[];
  done: DoneItem[];
};

export async function fetchTramites(): Promise<TramitesPage> {
  return (await getJSON('/api/panel/tramites')) as TramitesPage;
}

/**
 * The reading on demand: asks MiCampus for the holds now (the student's own
 * session, the same call the old screen made). It is the only write of the
 * screen and it writes nothing to MiCampus: it reads, and stores what it read.
 */
export async function readHoldsNow(): Promise<unknown> {
  return send('/api/holds/sync', 'POST');
}

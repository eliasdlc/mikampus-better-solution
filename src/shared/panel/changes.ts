// Cambios: what the university moved in the last 7 days. Pure.
//
// Two kinds of evidence feed it. Grades, new assignments and announcements
// already have a ledger with their own time (pva_grade_change, pva_alert). Dates,
// the schedule and holds do not keep their old value anywhere, so the panel
// keeps a snapshot of them and a change is the difference between two reads:
// its time is when mikampus noticed it, not when the professor did it.
//
// A change is new until the student opens it or a day passes. "Desde ayer"
// counts from 00:00 of yesterday, never from the last visit. After 7 days it
// leaves the history.

import { DAY, startOfLocalDay, toLocalIso } from './time.ts';

export type ChangeKind =
  | 'grade_new'
  | 'grade_changed'
  | 'assignment_new'
  | 'announcement'
  | 'date_moved'
  | 'schedule_changed'
  | 'hold_added'
  | 'hold_removed';

export type Screen = 'notas' | 'hoy' | 'tramites' | 'ahora';

export const SCREEN_OF: Record<ChangeKind, Screen> = {
  grade_new: 'notas',
  grade_changed: 'notas',
  assignment_new: 'hoy',
  announcement: 'ahora',
  date_moved: 'hoy',
  schedule_changed: 'hoy',
  hold_added: 'tramites',
  hold_removed: 'tramites',
};

export const HISTORY_DAYS = 7;
export const NEW_FOR_MS = DAY;

// ── Snapshot diff ──────────────────────────────────────────────────────────

export type SnapshotKind = 'deadline' | 'class' | 'hold';
export type SnapshotEntry = { key: string; kind: SnapshotKind; value: string; label: string; courseId: number | null };
export type DetectedChange = {
  kind: ChangeKind;
  subjectKey: string;
  label: string;
  courseId: number | null;
  before: string | null;
  after: string | null;
};

// A student normally has no holds, and "read, and there are none" is not "never
// read": without this entry the first hold would seed the snapshot in silence.
export const NO_HOLDS: SnapshotEntry = { key: 'hold:none', kind: 'hold', value: '', label: 'Sin retenciones', courseId: null };

/**
 * What changed between the last snapshot and this read. With no previous
 * snapshot of a kind there is nothing to compare: the first read seeds it and
 * reports nothing, or the history would open with every date of the term.
 * The caller keeps the previous snapshot of a kind that comes back empty, and
 * sends NO_HOLDS when the holds were read and there are none.
 * A deadline that appears is not reported here (pva_alert already says "tarea
 * nueva"); one that disappears is not a move either.
 */
export function diffSnapshot(previous: readonly SnapshotEntry[], current: readonly SnapshotEntry[]): DetectedChange[] {
  const before = new Map(previous.map((entry) => [entry.key, entry]));
  const after = new Map(current.map((entry) => [entry.key, entry]));
  const seeded = new Set(previous.map((entry) => entry.kind));
  const changes: DetectedChange[] = [];

  for (const entry of current) {
    if (!seeded.has(entry.kind) || entry.key === NO_HOLDS.key) continue;
    const old = before.get(entry.key);
    const base = { subjectKey: entry.key, label: entry.label, courseId: entry.courseId };
    if (!old) {
      if (entry.kind === 'class') changes.push({ ...base, kind: 'schedule_changed', before: null, after: entry.value });
      if (entry.kind === 'hold') changes.push({ ...base, kind: 'hold_added', before: null, after: entry.value });
      continue;
    }
    if (old.value === entry.value) continue;
    const kind: ChangeKind = entry.kind === 'deadline' ? 'date_moved' : entry.kind === 'class' ? 'schedule_changed' : 'hold_added';
    changes.push({ ...base, kind, before: old.value, after: entry.value });
  }
  // A kind that vanished entirely is an empty read (a new term, a wiped table),
  // not every class dropped at once: it is not reported.
  const present = new Set(current.map((entry) => entry.kind));
  for (const old of previous) {
    if (after.has(old.key) || !present.has(old.kind) || old.key === NO_HOLDS.key) continue;
    const base = { subjectKey: old.key, label: old.label, courseId: old.courseId };
    if (old.kind === 'class') changes.push({ ...base, kind: 'schedule_changed', before: old.value, after: null });
    if (old.kind === 'hold') changes.push({ ...base, kind: 'hold_removed', before: old.value, after: null });
  }
  return changes;
}

// ── The history ────────────────────────────────────────────────────────────

export type ChangeRow = {
  id: string; // 'grade:12', 'alert:7', 'panel:3'
  kind: ChangeKind;
  title: string;
  courseId: number | null;
  courseLabel: string | null;
  platform: 'pva' | 'micampus';
  subjectKey: string;
  before: string | null;
  after: string | null;
  detectedAt: number; // ms
  seenAt: number | null; // ms
};

export type Change = Omit<ChangeRow, 'detectedAt' | 'seenAt'> & {
  screen: Screen;
  detectedAt: string;
  seenAt: string | null;
  isNew: boolean;
  sinceYesterday: boolean;
};

export function isNew(row: Pick<ChangeRow, 'detectedAt' | 'seenAt'>, now: number): boolean {
  return row.seenAt === null && now - row.detectedAt < NEW_FOR_MS;
}

export function buildChanges(rows: readonly ChangeRow[], now: number): { sinceYesterday: number; items: Change[]; from: string } {
  const from = now - HISTORY_DAYS * DAY;
  const yesterday = startOfLocalDay(now) - DAY;
  const items = rows
    .filter((row) => row.detectedAt > from && row.detectedAt <= now)
    .sort((a, b) => b.detectedAt - a.detectedAt || b.id.localeCompare(a.id))
    .map((row) => ({
      ...row,
      screen: SCREEN_OF[row.kind],
      detectedAt: toLocalIso(row.detectedAt),
      seenAt: row.seenAt === null ? null : toLocalIso(row.seenAt),
      isNew: isNew(row, now),
      sinceYesterday: row.detectedAt >= yesterday,
    }));
  return { sinceYesterday: items.filter((item) => item.sinceYesterday).length, items, from: toLocalIso(from) };
}

const CHANGE_ID = /^(grade|alert|panel):[1-9]\d{0,15}$/;
export function isChangeId(value: unknown): value is string {
  return typeof value === 'string' && CHANGE_ID.test(value);
}

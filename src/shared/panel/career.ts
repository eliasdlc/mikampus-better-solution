// Carrera: the pure rules behind the screen. The data is the requirements tree
// (what the last sync of MiCampus stored) and the degree path (where the
// pending courses would land). Nothing here reads the network or the clock, and
// no number is invented: a total the tree does not give is null, never zero.

import { termSortKey } from '../gpa.ts';
import type { DegreePathResponse } from '../schemas.ts';
import type { RequirementGroup, RequirementItem } from '../schemas.ts';

export type CreditBreakdown = { required: number; taken: number; inProgress: number; pending: number };

const EXEMPT_GRADE = 'EXO';

/** Every item of the tree once per course code, a non-candidate winning over a candidate. */
function uniqueItems(root: RequirementGroup): { item: RequirementItem; year: number | null }[] {
  const seen = new Map<string, { item: RequirementItem; year: number | null }>();
  const walk = (group: RequirementGroup, year: number | null) => {
    const here = group.kind === 'periodo' ? group.year : year;
    for (const item of group.items) {
      const known = seen.get(item.code);
      if (!known || (known.item.isCandidate && !item.isCandidate)) seen.set(item.code, { item, year: here });
    }
    for (const child of group.children) walk(child, here);
  };
  walk(root, null);
  return [...seen.values()];
}

/**
 * Approved (the official figure), in progress and pending credits over the
 * credits the pensum requires. Null when the tree does not say how many are
 * required or taken: the screen then says it does not know.
 */
export function creditBreakdown(root: RequirementGroup): CreditBreakdown | null {
  const { required, taken } = root.units;
  if (required == null || taken == null || !(required > 0) || taken < 0) return null;
  const inProgress = uniqueItems(root)
    .filter(({ item }) => item.status === 'in_progress')
    .reduce((acc, { item }) => acc + (item.units ?? 0), 0);
  return { required, taken, inProgress, pending: Math.max(0, required - taken - inProgress) };
}

/** (taken + in progress) over required, "si apruebas lo que llevas". */
export function projectedPercent(breakdown: CreditBreakdown | null): number | null {
  if (!breakdown) return null;
  return Math.min(100, Math.round(((breakdown.taken + breakdown.inProgress) / breakdown.required) * 100));
}

/** The three bar blocks as whole percentages that add up to 100 (largest remainder). */
export function segmentPercents(
  breakdown: CreditBreakdown | null
): { taken: number; inProgress: number; pending: number } | null {
  if (!breakdown) return null;
  const parts = [breakdown.taken, breakdown.inProgress, breakdown.pending].map((value) => (value / breakdown.required) * 100);
  const floors = parts.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = parts.map((part, i) => ({ i, rest: part - floors[i] })).sort((a, b) => b.rest - a.rest);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return { taken: floors[0], inProgress: floors[1], pending: floors[2] };
}

/**
 * The exempted courses: the report marks them with the grade EXO and no
 * credits. A credited course (convalidada, which does add credits) is not told
 * apart from an approved one in this data, so it is not listed.
 */
export function exemptCourses(root: RequirementGroup): RequirementItem[] {
  return uniqueItems(root)
    .map(({ item }) => item)
    .filter((item) => item.grade?.toUpperCase() === EXEMPT_GRADE);
}

export type MapCourse = {
  code: string;
  title: string;
  credits: number | null;
  status: 'taken' | 'in_progress' | 'estimated';
  exempt: boolean;
  /** How many courses approving it opens (only the degree path knows). */
  unlocks: number | null;
};

export type MapTerm = {
  /** `2027-1`, or null when the data does not place it in a cycle. */
  cycle: string | null;
  state: 'aprobado' | 'en_curso' | 'estimado';
  credits: number;
  /** The pensum year it belongs to, from the data; null when it does not say. */
  year: number | null;
  courses: MapCourse[];
};

// The three cycles of the year start in January, April and September.
function cycleOf(label: string | null | undefined): { cycle: string; sortKey: string } | null {
  const sortKey = label ? termSortKey(label) : null;
  if (!sortKey) return null;
  const period = { '01': 1, '04': 2, '09': 3 }[sortKey.slice(5)];
  return period ? { cycle: `${sortKey.slice(0, 4)}-${period}`, sortKey } : null;
}

/** `Enero de 2028` to `2028-1`; null when the label is not one of the three cycles. */
export function cycleLabel(label: string | null | undefined): string | null {
  return cycleOf(label)?.cycle ?? null;
}

function commonYear(years: (number | null)[]): number | null {
  const counts = new Map<number, number>();
  for (const year of years) if (year != null) counts.set(year, (counts.get(year) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

/**
 * The curriculum by cycle: what was approved and what runs now come from the
 * tree (grouped by the cycle each course was taken), what is left comes from
 * the degree path, labelled "estimado" because it is a projection.
 */
export function termMap(
  root: RequirementGroup,
  path: Pick<DegreePathResponse, 'available' | 'terms'> | null,
  opts: { currentTermLabel?: string | null }
): MapTerm[] {
  const current = cycleOf(opts.currentTermLabel);
  const buckets = new Map<string, { cycle: string | null; sortKey: string; rows: { item: RequirementItem; year: number | null }[] }>();
  for (const row of uniqueItems(root)) {
    if (row.item.status !== 'taken' && row.item.status !== 'in_progress') continue;
    const when = cycleOf(row.item.takenTerm) ?? (row.item.status === 'in_progress' ? current : null);
    const key = when?.sortKey ?? 'sin-ciclo';
    const bucket = buckets.get(key) ?? { cycle: when?.cycle ?? null, sortKey: key === 'sin-ciclo' ? '9999-99' : key, rows: [] };
    bucket.rows.push(row);
    buckets.set(key, bucket);
  }

  const past: MapTerm[] = [...buckets.values()]
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map((bucket) => {
      const running = bucket.rows.some(({ item }) => item.status === 'in_progress');
      return {
        cycle: bucket.cycle,
        state: running ? 'en_curso' : 'aprobado',
        credits: bucket.rows.reduce((acc, { item }) => acc + (item.units ?? 0), 0),
        year: commonYear(bucket.rows.map((row) => row.year)),
        courses: bucket.rows.map(({ item }) => ({
          code: item.code,
          title: item.title ?? item.code,
          credits: item.units,
          status: item.status === 'in_progress' ? ('in_progress' as const) : ('taken' as const),
          exempt: item.grade?.toUpperCase() === EXEMPT_GRADE,
          unlocks: null,
        })),
      };
    });

  const future: MapTerm[] = path?.available
    ? path.terms.map((term) => ({
        cycle: cycleOf(term.label)?.cycle ?? null,
        state: 'estimado' as const,
        credits: term.credits,
        year: commonYear(term.courses.map((c) => Number(c.blockLabel.match(/Año\s+(\d+)/)?.[1]) || null)),
        courses: term.courses.map((c) => ({
          code: c.code,
          title: c.title,
          credits: c.credits,
          status: 'estimated' as const,
          exempt: false,
          unlocks: c.unlocks,
        })),
      }))
    : [];
  return [...past, ...future];
}

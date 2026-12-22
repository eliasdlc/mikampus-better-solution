// "¿Voy a pasar?" per course: what the student has of what was graded, what
// they need in what is left to reach the pass mark, and a verdict. Pure.
//
// The PVA gradebook gives points per item and a course total, not the formula
// the professor chose. The only case this module trusts is the plain one: the
// gradable items add up to the course total, on a 0 to N scale. Anything else
// (a scale, items that do not add up, a total that is missing) is answered as
// "no se sabe" with the reason, never with a guess.

export const PASS_MARK = 70; // out of 100, PUCMM

// How far above what you need your current average must be before the verdict
// relaxes from "justo" to "a tu ritmo", in percentage points.
export const COMFORT_MARGIN = 5;

export type Verdict = 'pide_subir' | 'justo' | 'a_tu_ritmo' | 'ya_no_alcanza' | 'no_se_sabe';

export type UnknownReason =
  | 'sin_items' // nothing gradable in the gradebook
  | 'sin_total' // no course total to compare against
  | 'pesos_no_cuadran' // items do not add up to the total
  | 'escala' // an item is graded on a scale, not points
  | 'minimo_distinto' // an item does not start at 0
  | 'nada_evaluado'; // the sums work but nothing was graded yet

export type GradeItemInput = {
  id: number;
  name: string | null;
  itemtype: string; // 'mod' | 'manual' | 'course' | 'category' | 'outcome'
  grademin: number;
  grademax: number;
  scaleid: number | null;
  gradable: boolean;
  hidden: boolean;
  raw: number | null; // null = not graded
  gradedAt: number | null; // ms
  dueAt: number | null; // ms, from the assignment when there is one
  feedback: string | null;
};

export type Standing = {
  verdict: Verdict;
  reason: UnknownReason | null;
  passMark: number;
  total: number | null;
  graded: number; // points already graded
  earned: number; // points obtained in what was graded
  remaining: number; // points not graded yet
  needed: number | null; // points needed in the remaining to reach the pass mark
  averagePct: number | null; // earned / graded
  neededPct: number | null; // needed / remaining
};

const EPSILON = 0.01;
const COUNTED = new Set(['mod', 'manual']);

export function courseStanding(items: readonly GradeItemInput[]): Standing {
  const courseItem = items.find((item) => item.itemtype === 'course') ?? null;
  const counted = items.filter((item) => COUNTED.has(item.itemtype) && item.gradable);
  const unknown = (reason: UnknownReason, total: number | null = null): Standing => ({
    verdict: 'no_se_sabe',
    reason,
    passMark: PASS_MARK,
    total,
    graded: 0,
    earned: 0,
    remaining: 0,
    needed: null,
    averagePct: null,
    neededPct: null,
  });

  if (counted.length === 0) return unknown('sin_items');
  if (counted.some((item) => item.scaleid !== null)) return unknown('escala');
  if (counted.some((item) => Math.abs(item.grademin) > EPSILON)) return unknown('minimo_distinto');
  if (!courseItem || !(courseItem.grademax > 0)) return unknown('sin_total');

  const total = courseItem.grademax;
  const sum = counted.reduce((acc, item) => acc + item.grademax, 0);
  if (Math.abs(sum - total) > EPSILON) return unknown('pesos_no_cuadran', total);

  // A hidden grade is one the student cannot see yet: it counts as not graded.
  const done = counted.filter((item) => item.raw !== null && !item.hidden);
  const graded = done.reduce((acc, item) => acc + item.grademax, 0);
  const earned = done.reduce((acc, item) => acc + (item.raw as number), 0);
  const remaining = total - graded;
  const target = (PASS_MARK / 100) * total;
  const needed = Math.max(0, target - earned);
  const averagePct = graded > 0 ? (earned / graded) * 100 : null;
  const neededPct = remaining > EPSILON ? (needed / remaining) * 100 : needed > EPSILON ? Infinity : 0;

  const base = { passMark: PASS_MARK, total, graded, earned, remaining, needed, averagePct };
  if (needed > remaining + EPSILON) {
    return { ...base, verdict: 'ya_no_alcanza', reason: null, neededPct: null };
  }
  if (averagePct === null) {
    return { ...base, verdict: 'no_se_sabe', reason: 'nada_evaluado', neededPct };
  }
  const verdict: Verdict =
    neededPct > averagePct + EPSILON ? 'pide_subir' : averagePct - neededPct < COMFORT_MARGIN ? 'justo' : 'a_tu_ritmo';
  return { ...base, verdict, reason: null, neededPct };
}

/** The verdict that asks the most of the student, for the Notas card. */
const URGENCY: Record<Verdict, number> = { ya_no_alcanza: 0, pide_subir: 1, justo: 2, no_se_sabe: 3, a_tu_ritmo: 4 };

// How far the average is above what is needed; unknown is the safest place to wait.
function margin(standing: Standing): number {
  if (standing.averagePct === null || standing.neededPct === null || !Number.isFinite(standing.neededPct)) return Infinity;
  return standing.averagePct - standing.neededPct;
}

/**
 * The courses most urgent first. Inside one verdict the thinner margin over
 * what is needed comes first; a full tie keeps the order it came in.
 */
export function sortByUrgency<T extends { standing: Standing }>(courses: readonly T[]): T[] {
  return [...courses].sort((a, b) => {
    const byVerdict = URGENCY[a.standing.verdict] - URGENCY[b.standing.verdict];
    if (byVerdict !== 0) return byVerdict;
    const ma = margin(a.standing);
    const mb = margin(b.standing);
    return ma === mb ? 0 : ma < mb ? -1 : 1;
  });
}

export function mostUrgent<T extends { standing: Standing }>(courses: readonly T[]): T | null {
  return sortByUrgency(courses)[0] ?? null;
}

/**
 * The student's grade report of a course in the PVA, for the "Ver el reporte"
 * key. Built from the site address the PVA client stored: http or https only,
 * and rebuilt from its origin and path, so a login, a query (a token) or a
 * fragment in the stored address can never reach the link. Null when there is
 * no usable address.
 */
export function gradeReportUrl(siteUrl: string | null | undefined, courseId: number | string): string | null {
  if (!siteUrl || !/^\d+$/.test(String(courseId))) return null;
  let site: URL;
  try {
    site = new URL(siteUrl);
  } catch {
    return null;
  }
  if (site.protocol !== 'https:' && site.protocol !== 'http:') return null;
  const base = `${site.origin}${site.pathname.replace(/\/+$/, '')}`;
  return `${base}/grade/report/user/index.php?id=${courseId}`;
}

/** An item is "small" when it is worth under a tenth of the course. */
const SMALL_SHARE = 0.1;

export type PassExample =
  | { kind: 'plain'; needed: number; remaining: number }
  | {
      kind: 'split';
      /** The small items, at one round figure each. `label` is their shared name without the number. */
      small: { label: string; count: number; each: number; max: number };
      /** The big ones carry the rest. */
      big: { names: string[]; needed: number; max: number };
    };

// "Taller 3" and "Taller 4" share "Taller"; mixed names have no common label.
function sharedLabel(names: readonly string[]): string | null {
  const stems = new Set(names.map((name) => name.replace(/[\s\d.:-]+$/u, '').trim()));
  const [only] = [...stems];
  return stems.size === 1 && only ? only : null;
}

/**
 * One way to reach the pass mark, as the Panel's "Por ejemplo". It is an
 * illustration, not a plan: small pending items at the round figure that
 * covers their share, and the big ones carry the rest. Null when there is
 * nothing to illustrate: already reached, out of reach or not known.
 */
export function exampleToPass(items: readonly GradeItemInput[]): PassExample | null {
  const standing = courseStanding(items);
  if (standing.needed === null || standing.neededPct === null) return null;
  if (standing.verdict === 'ya_no_alcanza' || standing.verdict === 'no_se_sabe') return null;
  if (standing.needed <= EPSILON || standing.remaining <= EPSILON || !Number.isFinite(standing.neededPct)) return null;

  const pending = items.filter(
    (item) => COUNTED.has(item.itemtype) && item.gradable && (item.raw === null || item.hidden)
  );
  const limit = (standing.total ?? 0) * SMALL_SHARE;
  const small = pending.filter((item) => item.grademax < limit);
  const big = pending.filter((item) => item.grademax >= limit);
  const label = small.length ? sharedLabel(small.map((item) => item.name ?? '')) : null;
  const sameMax = small.length > 0 && small.every((item) => item.grademax === small[0].grademax);
  if (small.length === 0 || big.length === 0 || !label || !sameMax) {
    return { kind: 'plain', needed: standing.needed, remaining: standing.remaining };
  }

  const max = small[0].grademax;
  const each = Math.ceil((max * standing.neededPct) / 100 - EPSILON);
  const bigMax = big.reduce((acc, item) => acc + item.grademax, 0);
  const bigNeeded = Math.max(0, standing.needed - each * small.length);
  return {
    kind: 'split',
    small: { label, count: small.length, each, max },
    big: { names: big.map((item) => item.name ?? 'Sin nombre'), needed: bigNeeded, max: bigMax },
  };
}

export function asksForAction(verdict: Verdict): boolean {
  return verdict === 'pide_subir' || verdict === 'ya_no_alcanza';
}

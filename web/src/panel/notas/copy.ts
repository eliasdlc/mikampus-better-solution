import { exampleToPass, type GradeItemInput, type PassExample, type Standing, type UnknownReason, type Verdict } from '../../../../src/shared/panel/standing.ts';
import { parseServerDate } from '../../lib/time.ts';
import { shortDate, time } from '../format.ts';
import type { GradedItem, PendingItem, SourceRead } from './api.ts';

// The words of Notas, written once. They are the verdicts of DESIGN.md and the
// sentences that explain a figure; what the data does not say is said as unknown.

export const VERDICT_WORD: Record<Verdict, string> = {
  pide_subir: 'pide subir',
  justo: 'justo, pasas',
  a_tu_ritmo: 'a tu ritmo, pasas',
  ya_no_alcanza: 'ya no alcanza',
  no_se_sabe: 'no se sabe',
};

/** The two verdicts that ask something of the student wear the inverted tag. */
export const ASKS_FOR_ACTION: ReadonlySet<Verdict> = new Set<Verdict>(['pide_subir', 'ya_no_alcanza']);

export const UNKNOWN_WORD: Record<UnknownReason, string> = {
  sin_items: 'La PVA no tiene nada con nota en esta materia todavía.',
  sin_total: 'La PVA no publica el total de esta materia, así que no puedo calcular lo que falta.',
  pesos_no_cuadran: 'Lo que vale cada evaluación no suma el total de la materia, así que no puedo calcular lo que falta.',
  escala: 'Una evaluación usa una escala en lugar de puntos, así que no puedo calcular lo que falta.',
  minimo_distinto: 'Una evaluación no empieza en 0 puntos, así que no puedo calcular lo que falta.',
  nada_evaluado: 'Todavía no hay nada evaluado.',
};

/** `16`, `2.5`: points without trailing zeros. */
export function points(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function percent(value: number): string {
  return `${Math.round(value)}\u202f%`; // a narrow no-break space keeps "72 %" together
}

export type Line = { text: string; strong?: boolean }[];

/** The sentence under a course's bar. Bold marks the two figures that matter. */
export function standingLine(s: Standing): Line {
  if (s.verdict === 'no_se_sabe' && s.reason && s.reason !== 'nada_evaluado') return [{ text: UNKNOWN_WORD[s.reason] }];
  if (s.reason === 'nada_evaluado') {
    return [
      { text: 'Todavía no hay nada evaluado. Necesitas ' },
      { text: points(s.needed ?? 0), strong: true },
      { text: ` de los ${points(s.remaining)} que faltan.` },
    ];
  }
  const had: Line = [
    { text: 'Llevas ' },
    { text: points(s.earned), strong: true },
    { text: ` de ${points(s.graded)} evaluados (${percent(s.averagePct ?? 0)}). ` },
  ];
  if (s.verdict === 'ya_no_alcanza') {
    return [...had, { text: `Aun con todo lo que falta llegarías a ${points(s.earned + s.remaining)} de ${points(s.total ?? 0)}.` }];
  }
  if ((s.needed ?? 0) <= 0) return [...had, { text: `Ya tienes los ${points(s.passMark)} que se piden: lo que falta suma.` }];
  return [
    ...had,
    { text: 'Necesitas ' },
    { text: points(s.needed ?? 0), strong: true },
    { text: ` de los ${points(s.remaining)} que faltan: ` },
    { text: percent(s.neededPct ?? 0), strong: true },
    { text: '.' },
  ];
}

/** A plain-text twin of the line, for the accessible name of the bar. */
export function lineText(line: Line): string {
  return line.map((part) => part.text).join('');
}

/** Rebuilds the gradebook rows the shared example needs from what the API sends. */
export function exampleFor(standing: Standing, graded: readonly GradedItem[], pending: readonly PendingItem[]): PassExample | null {
  if (standing.total === null) return null;
  const base = { itemtype: 'mod', grademin: 0, scaleid: null, gradable: true, hidden: false, gradedAt: null, dueAt: null, feedback: null };
  const items: GradeItemInput[] = [
    { ...base, id: -1, name: null, itemtype: 'course', grademax: standing.total, raw: null },
    ...graded.map((g) => ({ ...base, id: g.id, name: g.name, grademax: g.max, raw: g.earned })),
    ...pending.map((p) => ({ ...base, id: p.id, name: p.name, grademax: p.max, raw: null })),
  ];
  return exampleToPass(items);
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

export function exampleText(example: PassExample): string {
  if (example.kind === 'plain') return `Por ejemplo: ${points(example.needed)} de ${points(example.remaining)} entre lo que falta.`;
  const { small, big } = example;
  const names = big.names.length > 4 ? `las ${big.names.length} evaluaciones grandes` : joinNames(big.names);
  return `Por ejemplo: ${points(small.each)} de ${points(small.max)} en cada ${small.label.toLowerCase()} y ${points(big.needed)} de ${points(big.max)} entre ${names}.`;
}

/** `hoy`, or `mar 2 feb`. A missing date says so. */
export function dueLabel(iso: string | null, now: Date): string {
  if (!iso) return 'sin fecha';
  const due = parseServerDate(iso);
  if (Number.isNaN(due.getTime())) return 'sin fecha';
  return due.toDateString() === now.toDateString() ? 'hoy' : shortDate(due);
}

export const PASS_MARK_COPY = 'Una materia se aprueba con 70 de 100.';

/** `hoy, 1:48 p. m.`, or the day when it is not today; null when it was never read. */
export function readWhen(source: SourceRead, now: Date): string | null {
  if (!source?.lastSuccessAt) return null;
  const at = parseServerDate(source.lastSuccessAt);
  if (Number.isNaN(at.getTime())) return null;
  const day = at.toDateString() === now.toDateString() ? 'hoy' : shortDate(at);
  return `${day}, ${time(at)}`;
}

/** `leído hoy, 1:48 p. m., de la PVA`. */
export function readLabel(source: SourceRead, now: Date): string {
  const when = readWhen(source, now);
  return when ? `leído ${when}, de la PVA` : 'Todavía no se ha leído de la PVA';
}

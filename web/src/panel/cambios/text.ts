import type { Change, ChangeKind } from './api.ts';
import { shortDate } from '../format.ts';
import { clockOf, dayOf, daysApart } from '../ahora/time.ts';

// How a change reads. Pure: the API's answer comes in, words go out. A value
// the ledger does not have stays missing: no sentence is built around a guess.

const OFFSET_MS = -4 * 3_600_000;

/** The Santo Domingo wall time (`YYYY-MM-DDTHH:MM`) of a ledger value in seconds, or null. */
function wallFromSeconds(value: string | null): string | null {
  if (value === null) return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000 + OFFSET_MS).toISOString().slice(0, 16);
}

export function platformLabel(platform: Change['platform']): string {
  return platform === 'pva' ? 'PVA' : 'MiCampus';
}

export function describeChange(change: Change): { headline: string; detail: string | null } {
  const { title, courseLabel: course, before, after } = change;
  switch (change.kind) {
    case 'grade_new':
      return { headline: course ? `${course}: nota nueva en ${title}` : `Nota nueva en ${title}`, detail: after ? `Nota: ${after}` : null };
    case 'grade_changed':
      return {
        headline: course ? `${course}: cambió la nota de ${title}` : `Cambió la nota de ${title}`,
        detail: before && after ? `Antes ${before}, ahora ${after}` : null,
      };
    case 'assignment_new':
      return { headline: course ? `${course}: tarea nueva, ${title}` : `Tarea nueva: ${title}`, detail: null };
    case 'announcement':
      return { headline: course ? `${course}: ${title}` : title, detail: null };
    case 'date_moved': {
      const from = wallFromSeconds(before);
      const to = wallFromSeconds(after);
      return {
        headline: course ? `${course} movió la fecha de ${title}` : `Se movió la fecha de ${title}`,
        detail: from && to ? `Del ${shortDate(from.slice(0, 10))} al ${shortDate(to.slice(0, 10))}, ${clockOf(`${to}:00`)}` : null,
      };
    }
    case 'schedule_changed':
      return {
        headline: `Cambió el horario de ${title}`,
        detail: before && after ? `Antes: ${before}. Ahora: ${after}` : after ? `Ahora: ${after}` : before ? `Ya no aparece: ${before}` : null,
      };
    case 'hold_added':
      return { headline: `Nueva retención: ${title}`, detail: null };
    case 'hold_removed':
      return { headline: `Ya no aparece la retención: ${title}`, detail: null };
  }
}

/** `hoy, 9:12 a. m.`, `ayer, 6:40 p. m.` or `dom 17 ene`. `today` is `YYYY-MM-DD`. */
export function whenLabel(iso: string, today: string): string {
  const day = dayOf(iso);
  if (!day) return 'sin fecha';
  const apart = daysApart(today, day);
  if (apart === 0) return `hoy, ${clockOf(iso)}`;
  if (apart === -1) return `ayer, ${clockOf(iso)}`;
  return shortDate(day);
}

/** Where the change lives, so the student reads it next to what it changed. */
export function placeOf(change: Change): { to: string; label: string } {
  switch (change.screen) {
    case 'notas':
      return { to: change.courseId === null ? '/notas' : `/notas/${change.courseId}`, label: 'Ver en Notas' };
    case 'hoy':
      return { to: '/hoy', label: change.kind === 'date_moved' ? 'Ver en Esta semana' : 'Ver en Hoy' };
    case 'tramites':
      return { to: '/tramites', label: 'Ver en Trámites' };
    case 'ahora':
      return { to: '/hoy/aula', label: 'Ver en la PVA' };
  }
}

const PHRASES: readonly [ChangeKind, string, string][] = [
  ['grade_new', 'nota nueva', 'notas nuevas'],
  ['grade_changed', 'nota cambiada', 'notas cambiadas'],
  ['assignment_new', 'tarea nueva', 'tareas nuevas'],
  ['date_moved', 'fecha movida', 'fechas movidas'],
  ['schedule_changed', 'cambio de horario', 'cambios de horario'],
  ['announcement', 'aviso', 'avisos'],
  ['hold_added', 'retención nueva', 'retenciones nuevas'],
  ['hold_removed', 'retención que ya no aparece', 'retenciones que ya no aparecen'],
];

/** The line of Ahora: what moved since yesterday, in words. */
export function sinceYesterdayLine(items: readonly Change[]): string {
  const recent = items.filter((item) => item.sinceYesterday);
  if (recent.length === 0) return 'Nada cambió.';
  const parts = PHRASES.flatMap(([kind, one, many]) => {
    const count = recent.filter((item) => item.kind === kind).length;
    return count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];
  });
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}` : parts[0];
  return `${list}, ya ${recent.length === 1 ? 'marcado donde vive' : 'marcados donde viven'}.`;
}

/** The history in its two groups, newest first inside each. An empty group does not show. */
export function groupChanges(items: readonly Change[]): { title: string; items: Change[] }[] {
  const groups = [
    { title: 'Desde ayer', items: items.filter((item) => item.sinceYesterday) },
    { title: 'Antes, esta semana', items: items.filter((item) => !item.sinceYesterday) },
  ];
  return groups.filter((group) => group.items.length > 0);
}

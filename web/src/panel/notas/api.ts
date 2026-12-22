import { getJSON } from '../../lib/api.ts';
import type { Standing } from '../../../../src/shared/panel/standing.ts';
import type { Pause } from '../ui/paused.ts';

// What `/api/panel/notas` and `/api/panel/notas/:courseId` answer (src/panelApi.js).
export type { Standing };

export type SourceRead = {
  key: string;
  platform: string;
  status: 'ok' | 'stale' | 'failing' | 'never_synced' | 'not_applicable';
  lastSuccessAt: string | null;
  /** The student turned this reading off in Ajustes. */
  paused?: Pause;
} | null;

export type CourseSummary = {
  courseId: number;
  name: string;
  shortname: string;
  standing: Standing;
  /** Its end date in the PVA passed two weeks ago: it goes under "Ciclos anteriores". */
  ended?: boolean;
  /** A grade the student has not opened yet (only the list says it). */
  hasNewGrade?: boolean;
};

export type NotasResponse = {
  generatedAt: string;
  source: SourceRead;
  /** The current term, for the cycle in the hint. */
  term?: { label: string | null; startDate: string | null } | null;
  courses: CourseSummary[];
};

export type GradedItem = {
  id: number;
  name: string | null;
  gradedAt: string | null;
  earned: number;
  max: number;
  feedback: string | null;
  isNew: boolean;
};

export type PendingItem = { id: number; name: string | null; dueAt: string | null; max: number };

export type CourseDetail = CourseSummary & {
  generatedAt: string;
  source: SourceRead;
  graded: GradedItem[];
  pending: PendingItem[];
  /** The grade report of the course in the PVA, when the server knows its address. */
  reportUrl?: string | null;
};

export const fetchNotas = () => getJSON('/api/panel/notas') as Promise<NotasResponse>;
export const fetchNotasCurso = (courseId: number | string) =>
  getJSON(`/api/panel/notas/${courseId}`) as Promise<CourseDetail>;

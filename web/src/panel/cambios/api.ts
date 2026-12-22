import { getJSON, send } from '../../lib/api.ts';

// GET /api/panel/cambios and POST /api/panel/cambios/:id/visto (src/panelApi.js,
// rules in src/shared/panel/changes.ts). "Visto" is stored in mikampus only:
// opening a change never marks anything as read in the PVA.

export type ChangeKind =
  | 'grade_new'
  | 'grade_changed'
  | 'assignment_new'
  | 'announcement'
  | 'date_moved'
  | 'schedule_changed'
  | 'hold_added'
  | 'hold_removed';

export type Change = {
  id: string;
  kind: ChangeKind;
  title: string;
  courseId: number | null;
  courseLabel: string | null;
  platform: 'pva' | 'micampus';
  subjectKey: string;
  before: string | null;
  after: string | null;
  screen: 'notas' | 'hoy' | 'tramites' | 'ahora';
  detectedAt: string;
  seenAt: string | null;
  isNew: boolean;
  sinceYesterday: boolean;
};

export type Cambios = { generatedAt: string; sinceYesterday: number; items: Change[]; from: string };

export async function fetchCambios(): Promise<Cambios> {
  return (await getJSON('/api/panel/cambios')) as Cambios;
}

export async function markSeen(id: string): Promise<void> {
  await send(`/api/panel/cambios/${encodeURIComponent(id)}/visto`, 'POST');
}

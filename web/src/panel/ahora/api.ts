import { getJSON, send } from '../../lib/api.ts';

// What Ahora remembers (src/panelFocus.js): the task in progress and what was
// marked "Listo" today. Only a mark inside mikampus: it never submits anything.

export type ActiveFocus = {
  id: number;
  taskKey: string;
  title: string;
  courseLabel: string | null;
  startedAt: string;
  elapsedMinutes: number;
};

export type DoneFocus = {
  id: number;
  taskKey: string;
  title: string;
  courseLabel: string | null;
  startedAt: string;
  finishedAt: string;
  minutes: number;
};

export type Focus = { generatedAt: string; today: string; active: ActiveFocus | null; doneToday: DoneFocus[] };

export type TaskRef = { taskKey: string; title: string; courseLabel: string | null };

export async function fetchFocus(): Promise<Focus> {
  return (await getJSON('/api/panel/ahora')) as Focus;
}

export async function startTask(task: TaskRef): Promise<Focus> {
  return (await send('/api/panel/ahora/empezar', 'POST', task)) as Focus;
}

export async function finishTask(): Promise<Focus> {
  return (await send('/api/panel/ahora/listo', 'POST')) as Focus;
}

export async function undoFocus(): Promise<Focus> {
  return (await send('/api/panel/ahora/deshacer', 'POST')) as Focus;
}

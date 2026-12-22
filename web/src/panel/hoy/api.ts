import { getJSON } from '../../lib/api.ts';

// The answer of GET /api/panel/hoy (src/panelApi.js, rules in
// src/shared/panel/today.ts and cards.ts). Every time is ISO with the Santo
// Domingo offset. A field that is `null` is something mikampus does not know.

export type NextItem = {
  kind: 'class' | 'deadline';
  id: string;
  title: string;
  courseLabel: string | null;
  room: string | null;
  startsAt: string;
  endsAt: string | null;
  ongoing: boolean;
  minutesLeft: number;
  firstStep: null;
  url: string | null;
};

export type AgendaItem =
  | {
      kind: 'class';
      id: string;
      title: string;
      courseCode: string | null;
      component: string | null;
      room: string | null;
      at: string;
      endsAt: string;
      ongoing: boolean;
      past: boolean;
    }
  | {
      kind: 'due' | 'delivered';
      id: string;
      title: string;
      courseLabel: string | null;
      at: string;
      submittedAt: string | null;
      submitted: boolean | null;
      past: boolean;
      url: string | null;
    };

export type WeekItem = {
  kind: 'due' | 'quiz' | 'rescue' | 'lost' | 'payment' | 'procedure';
  id: string;
  title: string;
  courseLabel: string | null;
  at: string;
  dueAt: string;
  cutoffAt: string | null;
  opensAt: string | null;
  dateChanged: boolean;
  attempts: null;
  url: string | null;
  /** Only a `payment`: integer cents and their currency. */
  amount?: { cents: number; currency: string };
  /** Only a `procedure`: how many professor evaluations are pending. */
  count?: number;
};

export type WeekDay = { date: string; weekday: string; daysFromToday: number; items: WeekItem[] };

export type CardState = 'ok' | 'first_time' | 'stale' | 'failed' | 'no_data' | 'paused';
export type CardKey = 'dinero' | 'inscripcion' | 'tramites' | 'notas';

export type Card = {
  key: CardKey;
  state: CardState;
  source: { key: string; platform: string; readAt: string | null } | null;
  dueAt: string | null;
  daysLeft: number | null;
  group: 'soon' | 'later';
  urgent: boolean;
  payment: boolean;
  summary: Record<string, unknown>;
  /** Only a `paused` card: the switch of Ajustes that turned its reading off. */
  paused?: { group: string; label: string };
};

export type SourceStatus = {
  key: string;
  platform: string;
  status: 'ok' | 'stale' | 'failing' | 'never_synced' | 'not_applicable';
  lastSuccessAt: string | null;
} | null;

export type Hoy = {
  generatedAt: string;
  today: string;
  term: string | null;
  next: NextItem | null;
  /** Between terms: the one that comes and the day it starts. */
  termAhead: { label: string; startsOn: string } | null;
  agenda: AgendaItem[];
  week: { days: WeekDay[]; rescue: WeekItem[]; lost: WeekItem[] };
  board: { soon: Card[]; later: Card[]; hidden: CardKey[] };
  sources: { schedule: SourceStatus; deadlines: SourceStatus; submissions: SourceStatus };
};

export async function fetchHoy(): Promise<Hoy> {
  return (await getJSON('/api/panel/hoy')) as Hoy;
}

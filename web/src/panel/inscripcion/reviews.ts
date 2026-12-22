import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, getJSON, send } from '../../lib/api.ts';
import type { Meeting } from '../../../../src/shared/schemas.ts';
import { usePanelQuery } from '../ahora/usePanelQuery.ts';
import type { SectionChoice } from './api.ts';
import { sendFate, type SendFate } from './reviewCopy.ts';

// "Esto cambia en MiCampus": the reviews the server makes (src/enrollmentReview.js).
// This side never says what to send. It asks for a review, shows it, and
// confirms with its id.

export type ReviewItem = {
  classNbr: string;
  code: string;
  title: string;
  section: string | null;
  credits: number | null;
  /** Another class of the same course (its practice): it does not count twice. */
  practice: boolean;
  meetings: Meeting[];
  status?: string | null;
  seats?: { open: number | null; capacity: number | null; full: boolean | null; at: string | null } | null;
  /** in: MiCampus said yes (to a drop too). waitlisted: it waits, it is not enrolled. unknown: it never said. */
  outcome: 'in' | 'waitlisted' | 'out' | 'unknown' | null;
  full: boolean;
  message: string | null;
};

export type ReviewState = 'open' | 'expired' | 'sending' | 'done' | 'stopped' | 'uncertain' | 'reconciled' | 'closed' | 'discarded';

export type Review = {
  id: string;
  kind: 'enroll' | 'drop';
  state: ReviewState;
  termLabel: string | null;
  items: ReviewItem[];
  expiresInMs: number;
  lifeMinutes: number;
  sentAt: string | null;
  finishedAt: string | null;
  /** When the schedule was read after sending. */
  checkedAt: string | null;
  seen: boolean;
  note: string | null;
};

export type AlternativeSection = SectionChoice & { practiceNeeded: boolean };
export type EnrolledCourse = {
  code: string;
  title: string;
  credits: number | null;
  termLabel: string | null;
  sections: { classNbr: string; section: string | null; component: string | null; practice: boolean; meetings: Meeting[] }[];
};

export type Reviews = {
  term: { term: string; code: string; label: string | null } | null;
  /** closable: several readings failed, so the student may close it by hand. */
  waiting: { kind: 'enroll' | 'drop'; state: 'sending' | 'uncertain'; reading: boolean; closable: boolean } | null;
  /** The last enrollment sent, with its answers. */
  review: Review | null;
  drop: Review | null;
  /** One that stopped before sending, until it was seen. */
  stopped: Review | null;
  agents: { id: string; kind: 'enroll' | 'drop'; at: string; courses: { code: string; title: string; classNbr: string | null }[] }[];
  enrolled: { courses: EnrolledCourse[]; credits: number | null; readAt: string | null };
  /** Sent and on the waiting list: not enrolled, no credits. */
  waitlisted: { code: string; title: string; section: string | null }[];
  droppable: { code: string; title: string; credits: number | null; termLabel: string | null; classNbr: string }[];
  /** By course code, for what did not enter. */
  alternatives: Record<string, { best: AlternativeSection | null; sections: AlternativeSection[] }>;
  finish: {
    classesStart: string | null;
    formalizeBy: string | null;
    payment: { label: string; dueOn: string; cents: number; currency: string } | null;
  };
  links: { pay: string; enroll: string };
};

type CartCourse = { code: string; title: string; section?: string | null; classNbr?: string };
/** What making a review answers: the review, or how the cart differs from the plan. */
export type Made = {
  review: Review | null;
  cart: { missing: CartCourse[]; extra: (CartCourse & { entered: boolean; waitlisted: boolean })[]; noSection: CartCourse[]; rows: number };
};

export type DropFacts = {
  course: {
    code: string;
    title: string;
    credits: number | null;
    termLabel: string | null;
    termCode: string | null;
    sections: { classNbr: string; section: string | null; meetings: Meeting[] }[];
  };
  today: string;
  credits: { before: number | null; after: number | null };
  seats: { open: number | null; full: boolean | null } | null;
  deadlines: { deleteBy: string | null; retainBy: string | null; penaltyFrom: string | null; readAt: string } | null;
  level: 'delete' | 'retain' | 'penalty' | 'desconocida';
  alternative: AlternativeSection | null;
};

const BASE = '/api/panel/inscripcion/revision';

/** How a review is asked for: with the cart as it is, or leaving it as the plan first. */
export type Ask = { mode: 'plan' } | { mode: 'asCart' } | { mode: 'arrange' } | { mode: 'swap'; code: string; sectionId: number };

const make = (ask: Ask) =>
  (ask.mode === 'arrange' || ask.mode === 'swap'
    ? send(`${BASE}/carrito`, 'POST', ask.mode === 'swap' ? { swap: { code: ask.code, sectionId: ask.sectionId } } : {})
    : send(BASE, 'POST', { asCart: ask.mode === 'asCart' })) as Promise<Made>;

export const confirmEnroll = (reviewId: string) => send('/api/enroll', 'POST', { reviewId }) as Promise<{ review: Review }>;
export const confirmDrop = (reviewId: string, confirmCode: string) =>
  send('/api/my-schedule/drop', 'POST', { reviewId, confirmCode }) as Promise<{ review: Review }>;

export const discard = (id: string) => send(`${BASE}/${encodeURIComponent(id)}/descartar`, 'POST') as Promise<Reviews>;
export const markSeen = (id: string) => send(`${BASE}/${encodeURIComponent(id)}/vista`, 'POST') as Promise<Reviews>;
/** "Ya lo revisé en MiCampus": it stays as not known, and another review can be made. */
export const closeByHand = (id: string) => send(`${BASE}/${encodeURIComponent(id)}/cerrar`, 'POST') as Promise<Reviews>;
export const readScheduleAgain = () => send(`${BASE}/leer`, 'POST') as Promise<Reviews>;

const KEY = 'inscripcion-revision';
const WAITING_MS = 3_000;

/** What was sent, what is enrolled and what waits. It asks often while MiCampus has not answered. */
export function useReviews() {
  const client = useQueryClient();
  const waiting = client.getQueryData<Reviews>(['panel', KEY])?.waiting;
  return usePanelQuery(KEY, () => getJSON(BASE) as Promise<Reviews>, waiting ? WAITING_MS : undefined);
}

/** After anything that changes them: both readings of Inscripción again. */
export function useRefreshReviews() {
  const client = useQueryClient();
  return (data?: Reviews) => {
    if (data) client.setQueryData(['panel', KEY], data);
    void client.invalidateQueries({ queryKey: ['panel', KEY] });
    void client.invalidateQueries({ queryKey: ['panel', 'inscripcion'] });
  };
}

// A review is made once for the page that shows it: nothing asks again by
// itself, because each one is a reading of MiCampus and retires the one before.
const ONCE = { gcTime: 0, staleTime: Infinity, retry: false, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export function useMadeReview(ask: Ask) {
  return useQuery({ queryKey: ['review', ask], queryFn: () => make(ask), ...ONCE });
}

/** The review of a drop and the facts it was made with, always read together. */
export const useDropReview = (classNbr: string, enabled: boolean) =>
  useQuery({
    queryKey: ['review', 'drop', classNbr],
    queryFn: () => send(`${BASE}/baja/${encodeURIComponent(classNbr)}`, 'POST') as Promise<{ review: Review; facts: DropFacts }>,
    enabled,
    ...ONCE,
  });

/**
 * What became of a confirmation that failed. A refusal can prove that nothing
 * was sent; a lost connection or a server error cannot, so the review is read
 * until the server says what it did with it.
 */
export function useSendFate(id: string | null, error: Error | null): { fate: SendFate | null; note: string | null } {
  const code = error instanceof ApiError ? error.code : null;
  const known = error && id ? sendFate(code, undefined) : null;
  const asked = useQuery({
    queryKey: ['review', 'fate', id],
    queryFn: async () => {
      try {
        return ((await getJSON(`${BASE}/envio/${encodeURIComponent(id!)}`)) as { review: Review }).review;
      } catch (failure) {
        if (failure instanceof ApiError && failure.code === 'no_review') return null;
        throw failure;
      }
    },
    enabled: known === 'reading',
    ...ONCE,
    refetchInterval: (query) => (query.state.data === undefined ? WAITING_MS : false),
  });
  if (known !== 'reading') return { fate: known, note: null };
  if (asked.data === undefined) return { fate: 'reading', note: null };
  return { fate: asked.data ? sendFate(code, asked.data.state) : 'nothing', note: asked.data?.note ?? null };
}

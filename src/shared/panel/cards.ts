// The board of Hoy: Dinero, Inscripción, Trámites and Notas. The date decides
// the order, never a stored position: what is due within 7 days comes first
// with its days, the rest folds under "Más adelante". Pure.

import { daysBetween, toLocalIso } from './time.ts';

export const CARD_KEYS = ['dinero', 'inscripcion', 'tramites', 'notas'] as const;
export type CardKey = (typeof CARD_KEYS)[number];

export const SOON_DAYS = 7;

// ok: fresh. first_time: never read yet. stale: read, but too long ago.
// failed: the last reads failed; what is shown is the old reading.
// no_data: mikampus has no way to know this today.
// paused: the student turned its reading off in Ajustes; `paused` names the switch.
export type CardState = 'ok' | 'first_time' | 'stale' | 'failed' | 'no_data' | 'paused';

// The verdict of src/shared/sourceHealth.ts, or null when no source feeds the card.
export type SourceVerdict = 'ok' | 'stale' | 'failing' | 'never_synced' | 'not_applicable';

export type CardInput = {
  key: CardKey;
  source: { key: string; platform: 'micampus' | 'pva' | 'public' | 'local'; status: SourceVerdict; lastSuccessAt: string | null } | null;
  dueAt: number | null; // ms
  // Asks for action without a date (a course that "pide subir", a hold).
  urgent?: boolean;
  // A payment notice: hiding the card never hides it.
  payment?: boolean;
  summary: Record<string, unknown>;
};

// Why a card has no reading: the source is switched off until its first live
// reading (sin_verificar), or it never read yet (sin_lectura). Charges in two
// currencies cannot be added up (monedas_distintas).
export type NoReadingReason = 'sin_verificar' | 'sin_lectura' | 'monedas_distintas';

// Every amount is integer cents in `currency`; `owed` is null without a reading.
export type DineroCardSummary = {
  owed: number | null;
  currency: string | null;
  next: { label: string; amount: number; dueAt: string } | null;
  reason?: NoReadingReason;
  message?: string;
};

export type TramitesCardSummary = {
  holds: { title: string; blocksEnrollment: boolean | null; link: string | null }[];
  // null while the evaluation has no reading; then evaluationsReason says why.
  evaluations: { pending: number; dueAt: string | null } | null;
  evaluationsReason?: NoReadingReason;
};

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
  paused?: { group: string; label: string };
};

export function cardState(source: CardInput['source']): CardState {
  if (!source) return 'no_data';
  switch (source.status) {
    case 'ok':
      return 'ok';
    case 'stale':
      return 'stale';
    case 'failing':
      return 'failed';
    case 'never_synced':
      return 'first_time';
    default:
      return 'no_data';
  }
}

function toCard(input: CardInput, now: number): Card {
  const daysLeft = input.dueAt === null ? null : daysBetween(now, input.dueAt);
  // Overdue is still "soon": a missed date is the most urgent thing on the board.
  const soon = (daysLeft !== null && daysLeft <= SOON_DAYS) || Boolean(input.urgent);
  return {
    key: input.key,
    state: cardState(input.source),
    source: input.source
      ? { key: input.source.key, platform: input.source.platform, readAt: input.source.lastSuccessAt }
      : null,
    dueAt: input.dueAt === null ? null : toLocalIso(input.dueAt),
    daysLeft,
    group: soon ? 'soon' : 'later',
    urgent: Boolean(input.urgent),
    payment: Boolean(input.payment),
    summary: input.summary,
  };
}

/**
 * The board in its order. Dated cards by date; undated ones after them in the
 * fixed order of CARD_KEYS, so two reads with the same data never reorder.
 * A hidden card is left out, except a payment that falls within 7 days.
 */
export function buildBoard(
  inputs: readonly CardInput[],
  hidden: ReadonlySet<CardKey>,
  now: number
): { soon: Card[]; later: Card[]; hidden: CardKey[] } {
  const rank = (card: Card) => CARD_KEYS.indexOf(card.key);
  const byDate = (a: Card, b: Card) => {
    if (a.dueAt !== null && b.dueAt !== null) return Date.parse(a.dueAt) - Date.parse(b.dueAt) || rank(a) - rank(b);
    if (a.dueAt !== null) return -1;
    if (b.dueAt !== null) return 1;
    return rank(a) - rank(b);
  };
  const cards = inputs
    .map((input) => toCard(input, now))
    .filter((card) => !hidden.has(card.key) || (card.payment && card.group === 'soon'))
    .sort(byDate);
  return {
    soon: cards.filter((card) => card.group === 'soon'),
    later: cards.filter((card) => card.group === 'later'),
    hidden: CARD_KEYS.filter((key) => hidden.has(key)),
  };
}

export function isCardKey(value: unknown): value is CardKey {
  return typeof value === 'string' && (CARD_KEYS as readonly string[]).includes(value);
}

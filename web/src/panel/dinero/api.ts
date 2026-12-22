import { getJSON } from '../../lib/api.ts';
import type { Estimate } from '../../../../src/shared/panel/finance.ts';
import type { Pause } from '../ui/paused.ts';

// The answer of GET /api/panel/dinero (src/panelApi.js, rules in
// src/shared/panel/finance.ts). Amounts are integer cents with their currency;
// only `moneyFromCents` writes them. A `null` is something mikampus does not know.

export type { Estimate };

export type SourceRead = {
  key: string;
  platform: string;
  status: 'ok' | 'stale' | 'failing' | 'never_synced' | 'not_applicable';
  lastSuccessAt: string | null;
  /** The student turned this reading off in Ajustes. */
  paused?: Pause;
} | null;

export type DueRow = {
  label: string;
  term: string | null;
  dueOn: string; // YYYY-MM-DD
  daysLeft: number;
  cents: number;
  currency: string;
  installment: { n: number; of: number } | null;
};

export type PaymentRow = { postedOn: string; label: string; cents: number; currency: string };

export type DineroPage = {
  generatedAt: string;
  source: SourceRead;
  links: { pay: string; history: string };
  /** Why there is no reading: `sin_verificar` (reader switched off), `sin_lectura`, `monedas_distintas`. */
  reason?: 'sin_verificar' | 'sin_lectura' | 'monedas_distintas';
  message?: string;
  owed: { cents: number; currency: string | null } | null;
  /** True only when MiCampus itself said there is nothing due. */
  nothingDue?: boolean;
  balance: { cents: number; currency: string } | null;
  due: DueRow[];
  history: PaymentRow[];
  nextTerm: Estimate | null;
};

export async function fetchDinero(): Promise<DineroPage> {
  return (await getJSON('/api/panel/dinero')) as DineroPage;
}

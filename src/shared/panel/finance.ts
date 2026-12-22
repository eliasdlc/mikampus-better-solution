// Dinero: what the student owes, by when, and what next term may cost. Pure:
// rows and `now` come in, an answer comes out. The readers of MiCampus
// (src/peoplesoft/account.js) parse their text with the helpers below, so the
// rules for an amount and a date live in one place.
//
// Money is integer cents with its currency, never a float: RD$ 18,450.00 is
// { cents: 1845000, currency: 'DOP' }. An error here never repeats the amount
// it could not read: the amounts are the most private thing in the app.

import { DAY, daysBetween, dayKeyToMs, toLocalIso } from './time.ts';

export type DateOrder = 'MDY' | 'DMY' | 'YMD';

export type Charge = {
  description: string;
  // The term the charge belongs to, as MiCampus writes it, or null when the
  // page does not say.
  term: string | null;
  dueOn: string; // YYYY-MM-DD
  cents: number;
  currency: string;
};

export type Payment = { postedOn: string; description: string; cents: number; currency: string };

/** A failure to read the page. `missing` names what was not there, never a value. */
export class PageShapeError extends Error {
  missing: string[];
  constructor(message: string, missing: string[] = []) {
    super(message);
    this.name = 'PageShapeError';
    this.missing = missing;
  }
}

// ── Amounts ────────────────────────────────────────────────────────────────

const CURRENCY_NOISE = /RD\$|US\$|DOP|USD|\$|\s/gi;

/**
 * "18,450.00", "18.450,00", "(1,000.00)" or "-1,000.00" to integer cents. The
 * separator followed by exactly two digits is the decimal one; three digits
 * after the last separator are thousands. Anything else is an error, because a
 * guessed amount is worse than none.
 */
export function parseAmount(text: string): number {
  let raw = String(text ?? '').replace(CURRENCY_NOISE, '');
  let negative = false;
  if (/^\(.*\)$/.test(raw)) {
    negative = true;
    raw = raw.slice(1, -1);
  }
  if (raw.startsWith('-')) {
    negative = !negative;
    raw = raw.slice(1);
  }
  if (!/^\d[\d.,]*$/.test(raw)) throw new PageShapeError('Un monto no se pudo leer', ['monto']);
  const last = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
  let whole = raw;
  let fraction = '00';
  let decimal: string | null = null;
  if (last >= 0) {
    const tail = raw.slice(last + 1);
    if (tail.length === 2) {
      whole = raw.slice(0, last);
      fraction = tail;
      decimal = raw[last];
    } else if (tail.length !== 3) {
      throw new PageShapeError('Un monto no se pudo leer', ['monto']);
    }
  }
  const groups = whole.split(/[.,]/);
  if (groups.slice(1).some((group) => group.length !== 3) || groups[0].length === 0) {
    throw new PageShapeError('Un monto no se pudo leer', ['monto']);
  }
  // One separator for thousands, the other for decimals, never both the same.
  const thousands = new Set(whole.match(/[.,]/g) ?? []);
  if (thousands.size > 1 || (decimal && thousands.has(decimal))) {
    throw new PageShapeError('Un monto no se pudo leer', ['monto']);
  }
  const cents = Number(groups.join('')) * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) throw new PageShapeError('Un monto no se pudo leer', ['monto']);
  return negative ? -cents : cents;
}

/** The ISO code of a currency as MiCampus writes it, or null when it says none. */
export function currencyCode(text: string | null | undefined): string | null {
  const value = String(text ?? '').trim().toUpperCase();
  if (!value) return null;
  if (value === 'RD$' || value === 'DOP') return 'DOP';
  if (value === 'US$' || value === 'USD') return 'USD';
  return /^[A-Z]{3}$/.test(value) ? value : null;
}

// ── Dates ──────────────────────────────────────────────────────────────────

/** The order a format hint such as "dd/mm/yyyy" or "MM/DD/YYYY" declares. */
export function declaredDateOrder(hint: string | null | undefined): DateOrder | null {
  const match = /\b(dd|mm|yyyy|aaaa)[/.-](dd|mm)[/.-](dd|mm|yyyy|aaaa|yy|aa)\b/i.exec(String(hint ?? ''));
  if (!match) return null;
  const parts = [match[1], match[2], match[3]].map((part) => part.toLowerCase()[0]);
  const order = parts.map((part) => (part === 'a' ? 'y' : part)).join('').toUpperCase();
  return order === 'MDY' || order === 'DMY' || order === 'YMD' ? order : null;
}

const NUMERIC = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/;

/**
 * The order of the numeric dates of one page: the one the page declares, else
 * the one its own values prove (a 13 or more in a place). Two proofs that
 * disagree, or no proof at all, is an error: 03/09 is not read as March or
 * September by guessing. `fallback` is what the caller knows of the page beyond
 * its values (the language it is written in); it only decides when they do not.
 */
export function dateOrder(values: readonly string[], declared: DateOrder | null, fallback: DateOrder | null = null): DateOrder {
  if (declared) return declared;
  const numeric = values.map((value) => NUMERIC.exec(value.trim())).filter((match) => match !== null);
  if (numeric.length === 0) return 'YMD';
  if (numeric.every((match) => match[1].length === 4)) return 'YMD';
  const firstIsDay = numeric.some((match) => Number(match[1]) > 12);
  const secondIsDay = numeric.some((match) => Number(match[2]) > 12);
  if (firstIsDay && secondIsDay) throw new PageShapeError('Las fechas de la página no siguen un solo formato', ['formato de fecha']);
  if (firstIsDay) return 'DMY';
  if (secondIsDay) return 'MDY';
  if (numeric.every((match) => match[1] === match[2])) return 'DMY';
  if (fallback) return fallback;
  throw new PageShapeError('La página no dice si sus fechas son día/mes o mes/día', ['formato de fecha']);
}

/** A date of the page to `YYYY-MM-DD`, with the order of `dateOrder`. */
export function toDayKey(value: string, order: DateOrder): string {
  const match = NUMERIC.exec(String(value ?? '').trim());
  if (!match) throw new PageShapeError('Una fecha no se pudo leer', ['fecha']);
  const [a, b, c] = [match[1], match[2], match[3]];
  const [year, month, day] = order === 'YMD' ? [a, b, c] : order === 'DMY' ? [c, b, a] : [c, a, b];
  if (year.length !== 4) throw new PageShapeError('Una fecha no se pudo leer', ['fecha']);
  const key = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const ms = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== key) {
    throw new PageShapeError('Una fecha no se pudo leer', ['fecha']);
  }
  return key;
}

/** The last minute of a local day: a charge due on the 22nd is not late at noon. */
export function endOfDay(dayKey: string): number | null {
  const start = dayKeyToMs(dayKey);
  return start === null ? null : start + DAY - 60_000;
}

// ── Installments ───────────────────────────────────────────────────────────

/** "Cuota 2 de 3" or "Installment 2 of 3", or null. */
export function installmentOf(description: string): { n: number; of: number } | null {
  const match = /\b(?:cuota|pago|installment)\s+(\d{1,2})\s+(?:de|of)\s+(\d{1,2})\b/i.exec(description ?? '');
  if (!match) return null;
  const n = Number(match[1]);
  const of = Number(match[2]);
  return n >= 1 && n <= of ? { n, of } : null;
}

// ── The card and the page ──────────────────────────────────────────────────

export type DineroSummary = {
  owed: number | null; // cents
  currency: string | null;
  next: { label: string; amount: number; dueAt: string } | null; // amount in cents
  reason?: string;
};

/** What is owed, from the charges due that MiCampus lists. */
export function dineroSummary(charges: readonly Charge[]): DineroSummary {
  if (charges.length === 0) return { owed: 0, currency: null, next: null };
  const currencies = new Set(charges.map((charge) => charge.currency));
  if (currencies.size > 1) return { owed: null, currency: null, next: null, reason: 'monedas_distintas' };
  const [currency] = currencies;
  const sorted = [...charges].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const first = sorted[0];
  const dueAt = endOfDay(first.dueOn);
  return {
    owed: charges.reduce((sum, charge) => sum + charge.cents, 0),
    currency,
    next: dueAt === null ? null : { label: first.description, amount: first.cents, dueAt: toLocalIso(dueAt) },
  };
}

export function dueRows(charges: readonly Charge[], now: number) {
  return [...charges]
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.description.localeCompare(b.description))
    .map((charge) => {
      const dueAt = endOfDay(charge.dueOn) as number;
      return {
        label: charge.description,
        term: charge.term,
        dueOn: charge.dueOn,
        daysLeft: daysBetween(now, dueAt),
        cents: charge.cents,
        currency: charge.currency,
        installment: installmentOf(charge.description),
      };
    });
}

export type Estimate =
  | {
      available: true;
      term: string;
      credits: number;
      pricePerCredit: number; // cents
      total: number; // cents
      currency: string;
      installments: { count: number; amount: number } | null;
      basis: { term: string; credits: number; termTotal: number; from: 'installments' | 'charges'; rows: string[] };
    }
  | { available: false; missing: string[] };

const sameTerm = (a: string | null, b: string | null) =>
  Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * Next term, as an estimate with its calculation. The price per credit comes
 * only from real charges of the current term: the term total over the credits
 * enrolled in it. Charges Due lists only what is still owed, so a paid
 * installment is not on it; the total is then rebuilt from the installments
 * ("Cuota 2 de 3" at the same amount, times 3), and without that marker every
 * charge of the term must be due. The total includes whatever fixed charges
 * the term carries: MiCampus does not split them out, so neither does this.
 * Any missing piece is named instead of guessed.
 */
export function estimateNextTerm(input: {
  charges: readonly Charge[];
  payments: readonly Payment[];
  currentTerm: string | null;
  currentCredits: number | null;
  nextTerm: string | null;
  nextCredits: number | null;
}): Estimate {
  const missing: string[] = [];
  if (!input.currentTerm) missing.push('el ciclo en curso');
  if (!input.nextTerm) missing.push('el próximo ciclo');
  if (!input.currentCredits || input.currentCredits <= 0) missing.push('los créditos inscritos este ciclo');
  if (!input.nextCredits || input.nextCredits <= 0) missing.push('los créditos del pénsum para el próximo ciclo');

  const ofTerm = input.charges.filter((charge) => sameTerm(charge.term, input.currentTerm));
  let termTotal: number | null = null;
  let from: 'installments' | 'charges' = 'charges';
  const currencies = new Set(ofTerm.map((charge) => charge.currency));
  if (ofTerm.length === 0) {
    missing.push('cargos del ciclo en curso en MiCampus');
  } else if (currencies.size > 1) {
    missing.push('cargos del ciclo en una sola moneda');
  } else {
    const parts = ofTerm.map((charge) => installmentOf(charge.description));
    if (parts.every((part) => part !== null)) {
      const counts = new Set(parts.map((part) => part!.of));
      const amounts = new Set(ofTerm.map((charge) => charge.cents));
      if (counts.size === 1 && amounts.size === 1) {
        termTotal = ofTerm[0].cents * parts[0]!.of;
        from = 'installments';
      } else {
        missing.push('cuotas iguales del ciclo en curso');
      }
    } else if (parts.some((part) => part !== null)) {
      missing.push('todas las cuotas del ciclo en curso');
    } else if (input.payments.length === 0) {
      termTotal = ofTerm.reduce((sum, charge) => sum + charge.cents, 0);
    } else {
      // Without installments and with payments made, part of the term may be
      // paid and off the list: the total would come out short.
      missing.push('el total del ciclo en curso (parte puede estar pagada)');
    }
  }

  if (missing.length > 0 || termTotal === null) return { available: false, missing };
  const currentCredits = input.currentCredits as number;
  const nextCredits = input.nextCredits as number;
  const pricePerCredit = Math.round(termTotal / currentCredits);
  const total = pricePerCredit * nextCredits;
  const count = from === 'installments' ? (installmentOf(ofTerm[0].description) as { of: number }).of : null;
  return {
    available: true,
    term: input.nextTerm as string,
    credits: nextCredits,
    pricePerCredit,
    total,
    currency: ofTerm[0].currency,
    installments: count ? { count, amount: Math.round(total / count) } : null,
    basis: { term: input.currentTerm as string, credits: currentCredits, termTotal, from, rows: ofTerm.map((charge) => charge.description) },
  };
}

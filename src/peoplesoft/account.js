import { db, logSync } from '../db.js';
import {
  PageShapeError,
  currencyCode,
  dateOrder,
  declaredDateOrder,
  parseAmount,
  toDayKey,
} from '../shared/panel/finance.ts';

// The student's account in MiCampus (Financial Account): what is due and by
// when, what was paid, and the balance.
//
// Every id below was read on the real pages on 22 Dec 2026, except the empty
// message of Account Balance, which that account did not show. The fixtures
// keep those ids with invented values.
//
// What it never does: it only opens the three summary pages and reads text.
// No click, no POST, no `TAPROW$N` (a detail action), no Payment, Direct
// Deposit or Payment Plan. scripts/test-account-parser.mjs runs it against a
// page that records every click and request.
//
// An unexpected page is an error that names what was missing. "Nothing due"
// is only said when MiCampus's own empty message is on the page: a broken
// selector must never read as "you owe nothing".
//
// The amounts are the most private thing in the app: they never go into a
// log, an error or the sync detail. Errors name ids, never values.

const BASE = 'https://micampus.pucmm.edu.do/psc/cs92pro/EMPLOYEE/SA/c/';

export const ACCOUNT_URLS = Object.freeze({
  balance: `${BASE}SSF_STUDENT_FL.SSF_FIN_ACCT_FL.GBL?Page=SSF_ACCT_BAL_FL&pslnkid=CS_S201603291709592420117801`,
  chargesDue: `${BASE}SSF_STUDENT_FL.SSF_CHRGS_DUE_FL.GBL?Page=SSF_CHRGS_DUE_FL&pslnkid=CS_S201606061419184192632831`,
  paymentHistory: `${BASE}SSF_STUDENT_FL.SSF_PMT_HIST_FL.GBL?Page=SSF_PMT_HIST_FL&pslnkid=CS_S201610262128097356486709`,
});

// Links the student opens; the reader never navigates to them.
export const ACCOUNT_LINKS = Object.freeze({
  pay: `${BASE}SSF_MAP_FL.SSF_SS_PMT_FL.GBL?pslnkid=CS_S201605082300228490016054`,
  history: ACCOUNT_URLS.paymentHistory,
});

// The message element of the Financial Account pages (seen in the recon).
export const ACCOUNT_MESSAGE = 'DERIVED_SSF_MSG_SSF_MSG_LONG';

// Charges Due, summary by due date: one row per date, with what is due on it.
// The date is the text of the row's link; MiCampus names the business unit that
// collects (PUCMM), not the concept, and does not say the term.
export const CHARGE_FIELDS = Object.freeze({
  dueOn: 'TAPROW',
  unit: 'BUS_UNIT_TBL_SF_DESCR',
  amount: 'DUE',
  currency: 'SSF_DUE_CHRG_VW_CURRENCY_CD',
});

// Payment History. `DESCR` is the business unit; what was paid is the link's text.
export const PAYMENT_FIELDS = Object.freeze({
  postedOn: 'SSF_POSTED_DATE',
  description: 'TAPROW',
  amount: 'PMT_AMT',
  currency: 'SSF_SS_POST_PAY_CURRENCY_CD',
});

// Account Balance, "What I Owe": one row per term, and the total under them.
export const BALANCE_FIELDS = Object.freeze({
  term: 'TAPROW',
  due: 'DUE',
  currency: 'SSF_SS_DERIVED_CURRENCY_CD',
});
export const BALANCE_TOTAL = 'TOTAL_DUE$0';

// The portal's own "nothing here" text, in Spanish or English.
const EMPTY_MESSAGE = /\b(no|sin|nothing|none|ning[uú]n|ninguna)\b/i;

// ── In the browser ─────────────────────────────────────────────────────────

/**
 * Runs inside the page through evaluate(): it can close over nothing, so the
 * ids come as its argument. Text only: it never reads an href or an onclick,
 * which is where PeopleSoft puts the routes with the student's id.
 */
export function extractFields({ fields = {}, singles = {}, message = null, container = null }) {
  const clean = (value) => String(value ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const rows = {};
  for (const [name, prefix] of Object.entries(fields)) {
    rows[name] = {};
    for (const el of document.querySelectorAll(`[id^="${prefix}$"]`)) {
      const index = el.id.slice(prefix.length + 1);
      if (/^\d+$/.test(index)) rows[name][index] = clean(el.textContent);
    }
  }
  const single = {};
  for (const [name, id] of Object.entries(singles)) {
    const el = document.getElementById(id);
    single[name] = el ? clean(el.textContent) : null;
  }
  const messageEl = message ? document.getElementById(message) : null;
  const containerEl = container ? document.querySelector(`[id^="${container}"]`) : null;
  const placeholders = [...document.querySelectorAll('[placeholder]')].map((el) => el.getAttribute('placeholder')).join(' ');
  const body = clean(document.body?.innerText ?? document.body?.textContent ?? '');
  const hint = `${placeholders} ${body.match(/\b(dd|mm|yyyy|aaaa)[/.-](dd|mm)[/.-](dd|mm|yyyy|aaaa|yy|aa)\b/i)?.[0] ?? ''}`;
  // MiCampus writes dates in the language of its headings: month first in English.
  const english = /\b(Due Date|Date Posted|Start Date)\b/i.test(body);
  return {
    rows,
    singles: single,
    message: messageEl ? clean(messageEl.textContent) : null,
    container: containerEl ? clean(containerEl.textContent) : null,
    dateHint: hint.trim() || null,
    english,
  };
}

// ── In node ────────────────────────────────────────────────────────────────

function indexes(rows) {
  const all = new Set();
  for (const values of Object.values(rows)) for (const key of Object.keys(values)) all.add(Number(key));
  return [...all].sort((a, b) => a - b);
}

/**
 * The rows of a grid, each field required unless listed optional. A row with
 * a field missing names the id (`SSF_DUE_DT$2`), never the value.
 */
function gridRows(raw, fields, { page, optional = [] }) {
  const missing = [];
  const rows = indexes(raw.rows).map((index) => {
    const row = { index };
    for (const [name, prefix] of Object.entries(fields)) {
      const value = raw.rows[name]?.[index];
      if (value) row[name] = value;
      else if (optional.includes(name)) row[name] = null;
      else missing.push(`${prefix}$${index}`);
    }
    return row;
  });
  if (missing.length) throw new PageShapeError(`${page}: faltan datos en la tabla de MiCampus`, missing);
  return rows;
}

function money(row, page) {
  const currency = currencyCode(row.currency);
  if (!currency) throw new PageShapeError(`${page}: una fila no dice su moneda`, [`moneda de la fila ${row.index}`]);
  return { cents: parseAmount(row.amount), currency };
}

/** An empty grid is "nothing here" only with the portal's own message. */
function emptyOrError(raw, page, expected) {
  if (raw.message && EMPTY_MESSAGE.test(raw.message)) return { empty: true, message: raw.message };
  if (raw.message) {
    throw new PageShapeError(`${page}: MiCampus muestra un mensaje que mikampus no reconoce como vacío`, [ACCOUNT_MESSAGE]);
  }
  throw new PageShapeError(`${page}: la página no tiene la tabla esperada ni el mensaje de vacío de MiCampus`, [
    ...expected,
    ACCOUNT_MESSAGE,
  ]);
}

/** The order the page declares or proves; else the one of the language it is written in. */
export function pageDateOrder(values, raw) {
  return dateOrder(values, declaredDateOrder(raw.dateHint), raw.english ? 'MDY' : null);
}

/** `term` comes from Account Balance, when a single term owes everything. */
export function parseChargesDue(raw, { term = null } = {}) {
  const page = 'Cargos pendientes';
  if (indexes(raw.rows).length === 0) {
    const { message } = emptyOrError(raw, page, [`${CHARGE_FIELDS.dueOn}$0`, `${CHARGE_FIELDS.amount}$0`]);
    return { charges: [], empty: true, emptyMessage: message };
  }
  const rows = gridRows(raw, CHARGE_FIELDS, { page });
  const order = pageDateOrder(rows.map((row) => row.dueOn), raw);
  const charges = rows.map((row) => ({
    description: `Pago a ${row.unit}`,
    term,
    dueOn: toDayKey(row.dueOn, order),
    ...money(row, page),
  }));
  return { charges, empty: false, emptyMessage: null };
}

export function parsePaymentHistory(raw) {
  const page = 'Historial de pagos';
  if (indexes(raw.rows).length === 0) {
    emptyOrError(raw, page, [`${PAYMENT_FIELDS.postedOn}$0`, `${PAYMENT_FIELDS.amount}$0`]);
    return { payments: [] };
  }
  const rows = gridRows(raw, PAYMENT_FIELDS, { page });
  const order = pageDateOrder(rows.map((row) => row.postedOn), raw);
  return {
    payments: rows.map((row) => ({ postedOn: toDayKey(row.postedOn, order), description: row.description, ...money(row, page) })),
  };
}

export function parseAccountBalance(raw) {
  const page = 'Balance de la cuenta';
  if (indexes(raw.rows).length === 0) {
    // Nothing owed: MiCampus says it in words and names no currency; the
    // accounts of PUCMM are kept in pesos.
    emptyOrError(raw, page, [`${BALANCE_FIELDS.term}$0`, BALANCE_TOTAL]);
    return { balance: { cents: 0, currency: 'DOP' }, term: null };
  }
  const rows = gridRows(raw, BALANCE_FIELDS, { page });
  if (!raw.singles?.total) throw new PageShapeError(`${page}: la página no tiene el total donde se esperaba`, [BALANCE_TOTAL]);
  const currencies = new Set(rows.map((row) => money({ ...row, amount: row.due }, page).currency));
  if (currencies.size > 1) throw new PageShapeError(`${page}: el total mezcla monedas`, [BALANCE_FIELDS.currency]);
  const [currency] = currencies;
  const owing = rows.filter((row) => parseAmount(row.due) !== 0);
  return { balance: { cents: parseAmount(raw.singles.total), currency }, term: owing.length === 1 ? owing[0].term : null };
}

// ── Navigation: open and read, nothing else ───────────────────────────────

// What a PeopleSoft page says instead of the component (MAPA-MICAMPUS.md,
// "Estados que el crawler debe distinguir").
function probePage(ready) {
  const text = document.body?.innerText ?? document.body?.textContent ?? '';
  return {
    ready: ready.some((selector) => document.querySelector(selector) !== null),
    notAuthorized: /not authorized for this page|no est[aá] autorizad/i.test(text),
    outsideNavigation: /bIsCalledOutsideNavigationCollection/.test(document.documentElement.outerHTML),
    login: document.querySelector('input[name="pwd"], input#pwd') !== null,
  };
}

/**
 * Opens a summary page and returns the frame that holds it. `ready` are the
 * selectors of the component (rows or its empty message). Anything else is an
 * error that names the page and what it did not find.
 */
export async function openSummaryPage(page, url, { label, ready, timeout = 30000 }) {
  await page.goto(url, { waitUntil: 'commit' });
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    for (const frame of page.frames()) {
      try {
        const probe = await frame.evaluate(probePage, ready);
        if (probe.ready) return frame;
        if (probe.notAuthorized) throw new PageShapeError(`${label}: MiCampus dice que no tienes acceso a esta página`, ['acceso']);
        if (probe.login) throw new PageShapeError(`${label}: la sesión de MiCampus venció`, ['sesión']);
        last = probe;
      } catch (err) {
        if (err instanceof PageShapeError) throw err;
        // A frame detached in the middle of an AJAX call: try again.
      }
    }
    await page.waitForTimeout(300);
  }
  if (last?.outsideNavigation) {
    throw new PageShapeError(`${label}: MiCampus no abrió la página fuera de su menú`, ['contexto Fluid']);
  }
  throw new PageShapeError(`${label}: la página no cargó lo esperado`, ready);
}

const rowsSelector = (fields) => Object.values(fields).map((prefix) => `[id^="${prefix}$"]`);

export async function fetchAccount(page, { userId, timeout } = {}) {
  try {
    const balancePage = await openSummaryPage(page, ACCOUNT_URLS.balance, {
      label: 'Balance de la cuenta',
      ready: [`[id="${BALANCE_TOTAL}"]`, `[id="${ACCOUNT_MESSAGE}"]`],
      timeout,
    });
    const { balance, term } = parseAccountBalance(
      await balancePage.evaluate(extractFields, { fields: BALANCE_FIELDS, singles: { total: BALANCE_TOTAL }, message: ACCOUNT_MESSAGE })
    );

    const charges = await openSummaryPage(page, ACCOUNT_URLS.chargesDue, {
      label: 'Cargos pendientes',
      ready: [...rowsSelector(CHARGE_FIELDS), `[id="${ACCOUNT_MESSAGE}"]`],
      timeout,
    });
    const due = parseChargesDue(await charges.evaluate(extractFields, { fields: CHARGE_FIELDS, message: ACCOUNT_MESSAGE }), { term });

    const history = await openSummaryPage(page, ACCOUNT_URLS.paymentHistory, {
      label: 'Historial de pagos',
      ready: [...rowsSelector(PAYMENT_FIELDS), `[id="${ACCOUNT_MESSAGE}"]`],
      timeout,
    });
    const { payments } = parsePaymentHistory(await history.evaluate(extractFields, { fields: PAYMENT_FIELDS, message: ACCOUNT_MESSAGE }));

    // Counts only: the amounts never reach the log.
    logSync({ userId, kind: 'account', status: 'ok', detail: `${due.charges.length} cargo(s), ${payments.length} pago(s)`, rows: due.charges.length + payments.length });
    return { charges: due.charges, chargesEmpty: due.empty, payments, balance };
  } catch (err) {
    const detail = err instanceof PageShapeError ? `${err.message} (${err.missing.join(', ')})` : 'la lectura de la cuenta falló';
    logSync({ userId, kind: 'account', status: 'error', detail, rows: 0 });
    throw err instanceof PageShapeError ? err : new Error('La lectura de la cuenta en MiCampus falló');
  }
}

// ── Storage ────────────────────────────────────────────────────────────────

// MiCampus is the truth: each reading replaces the last one whole.
export function saveAccount(userId, account, now = Date.now()) {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM account_charges WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM account_payments WHERE user_id = ?').run(userId);
    const charge = db.prepare(
      'INSERT INTO account_charges (user_id, description, term, due_on, amount_cents, currency, read_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const c of account.charges) charge.run(userId, c.description, c.term, c.dueOn, c.cents, c.currency, now);
    const payment = db.prepare(
      'INSERT INTO account_payments (user_id, posted_on, description, amount_cents, currency, read_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const p of account.payments) payment.run(userId, p.postedOn, p.description, p.cents, p.currency, now);
    db.prepare(
      `INSERT INTO account_balance (user_id, amount_cents, currency, charges_empty, read_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET amount_cents = excluded.amount_cents, currency = excluded.currency,
         charges_empty = excluded.charges_empty, read_at = excluded.read_at`
    ).run(userId, account.balance.cents, account.balance.currency, account.chargesEmpty ? 1 : 0, now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** The last reading, or null when the account was never read. */
export function readAccount(userId) {
  const balance = db
    .prepare('SELECT amount_cents AS cents, currency, charges_empty AS chargesEmpty, read_at AS readAt FROM account_balance WHERE user_id = ?')
    .get(userId);
  if (!balance) return null;
  const charges = db
    .prepare(
      'SELECT description, term, due_on AS dueOn, amount_cents AS cents, currency FROM account_charges WHERE user_id = ? ORDER BY due_on, id'
    )
    .all(userId)
    .map((row) => ({ ...row }));
  const payments = db
    .prepare(
      'SELECT posted_on AS postedOn, description, amount_cents AS cents, currency FROM account_payments WHERE user_id = ? ORDER BY posted_on DESC, id'
    )
    .all(userId)
    .map((row) => ({ ...row }));
  return {
    balance: { cents: balance.cents, currency: balance.currency },
    chargesEmpty: balance.chargesEmpty === 1,
    charges,
    payments,
    readAt: balance.readAt,
  };
}

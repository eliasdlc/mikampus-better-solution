// The rules of the Dinero screen (web/src/panel/dinero/rules.ts): which of the
// six states applies, what is overdue, the order, the installment bar, the
// words of the estimate and the amounts in cents. Pure, with the date injected
// and every row invented.
import assert from 'node:assert/strict';
import {
  dineroState,
  dueCycle,
  dueWords,
  estimateLines,
  installmentBar,
  isOverdue,
  missingWords,
  orderDue,
  readAtWords,
  readLine,
  recentPayments,
  splitMoney,
} from '../web/src/panel/dinero/rules.ts';

const row = (label, dueOn, daysLeft, n, of, extra = {}) => ({
  label,
  term: '2027-1',
  dueOn,
  daysLeft,
  cents: 1845000,
  currency: 'DOP',
  installment: n ? { n, of } : null,
  ...extra,
});

// ── The six states never mix ───────────────────────────────────────────────
const base = { reason: undefined, nothingDue: false, owed: null, due: [] };
assert.equal(dineroState({ ...base, reason: 'sin_verificar' }), 'gated');
assert.equal(dineroState({ ...base, reason: 'sin_lectura' }), 'unread');
assert.equal(dineroState({ ...base, reason: 'monedas_distintas', due: [row('a', '2027-01-22', 3)] }), 'mixed');
assert.equal(dineroState({ ...base, nothingDue: true, owed: { cents: 0, currency: null } }), 'nothing_due');
assert.equal(dineroState({ ...base, owed: { cents: 0, currency: null } }), 'unsaid', 'sin cargos y MiCampus no dijo que no hay: no es "no debes nada"');
assert.equal(dineroState({ ...base, due: [row('a', '2027-01-22', 3)] }), 'owed');
// The reader switched off wins over whatever else the page carries.
assert.equal(dineroState({ ...base, reason: 'sin_verificar', nothingDue: true, due: [row('a', '2027-01-22', 3)] }), 'gated');

// ── Overdue and the words of a date ────────────────────────────────────────
assert.equal(isOverdue({ daysLeft: -1 }), true);
assert.equal(isOverdue({ daysLeft: 0 }), false, 'vence hoy no es vencida: es hasta el final del día');
assert.equal(dueWords({ daysLeft: 3, dueOn: '2027-01-22' }), 'en 3 días, vie 22 ene');
assert.equal(dueWords({ daysLeft: 1, dueOn: '2027-01-20' }), 'mañana, mié 20 ene');
assert.equal(dueWords({ daysLeft: 0, dueOn: '2027-01-19' }), 'vence hoy, mar 19 ene');
assert.equal(dueWords({ daysLeft: -1, dueOn: '2027-01-18' }), 'venció ayer, lun 18 ene');
assert.equal(dueWords({ daysLeft: -5, dueOn: '2027-01-14' }), 'venció hace 5 días, jue 14 ene');

// ── The order: by date, then by name ───────────────────────────────────────
assert.deepEqual(
  orderDue([row('Cuota 3 de 3', '2027-02-19', 31, 3, 3), row('B', '2027-01-22', 3), row('A', '2027-01-22', 3), row('Vieja', '2027-01-10', -9)]).map((r) => r.label),
  ['Vieja', 'A', 'B', 'Cuota 3 de 3'],
  'lo vencido primero, luego por fecha y nombre'
);

// ── The installment bar: only when it is known, never guessed ──────────────
assert.deepEqual(installmentBar([row('Cuota 2 de 3', '2027-01-22', 3, 2, 3), row('Cuota 3 de 3', '2027-02-19', 31, 3, 3)]), { total: 3, paid: 1, left: 2 });
assert.deepEqual(installmentBar([row('Cuota 3 de 3', '2027-02-19', 31, 3, 3)]), { total: 3, paid: 2, left: 1 });
assert.equal(installmentBar([row('Cuota 1 de 3', '2027-01-15', -4, 1, 3), row('Cuota 2 de 3', '2027-02-19', 31, 2, 3)]), null, 'no lista la última cuota: no se sabe si está pagada o sin facturar');
assert.equal(installmentBar([row('Cuota 2 de 3', '2027-01-22', 3, 2, 3), row('Matrícula', '2027-01-22', 3, null)]), null, 'un cargo que no es cuota: sin barra');
assert.equal(installmentBar([row('Cuota 1 de 3', '2027-01-22', 3, 1, 3), row('Cuota 3 de 3', '2027-02-19', 31, 3, 3)]), null, 'cuotas que no son seguidas: sin barra');
assert.equal(installmentBar([row('Cuota 1 de 2', '2027-01-22', 3, 1, 2), row('Cuota 2 de 3', '2027-02-19', 31, 2, 3)]), null, 'planes distintos: sin barra');
assert.equal(installmentBar([]), null);
assert.equal(dueCycle([row('a', '2027-01-22', 3), row('b', '2027-02-19', 31)]), '2027-1');
assert.equal(dueCycle([row('a', '2027-01-22', 3), row('b', '2027-02-19', 31, null, null, { term: '2027-2' })]), null);
assert.equal(dueCycle([row('a', '2027-01-22', 3, null, null, { term: null })]), null, 'sin ciclo en la página: no se inventa');

// ── History, newest first and capped ───────────────────────────────────────
const pay = (postedOn) => ({ postedOn, label: `Pago ${postedOn}`, cents: 1760000, currency: 'DOP' });
assert.deepEqual(
  recentPayments([pay('2026-07-16'), pay('2026-12-12'), pay('2026-08-17'), pay('2026-09-18'), pay('2026-01-02')]).map((p) => p.postedOn),
  ['2026-12-12', '2026-09-18', '2026-08-17', '2026-07-16']
);

// ── The estimate says its calculation, and what is missing ─────────────────
const estimate = {
  available: true,
  term: '2027-2',
  credits: 21,
  pricePerCredit: 276750,
  total: 5811750,
  currency: 'DOP',
  installments: { count: 3, amount: 1937250 },
  basis: { term: '2027-1', credits: 20, termTotal: 5535000, from: 'installments', rows: ['Cuota 2 de 3'] },
};
assert.deepEqual(estimateLines(estimate), [
  { label: 'Lo que cuesta 2027-1', cents: 5535000 },
  { label: 'Entre 20 créditos: por crédito', cents: 276750 },
  { label: '21 créditos de 2027-2', cents: 5811750 },
]);
assert.equal(missingWords(['los créditos del pénsum para el próximo ciclo']), 'los créditos del pénsum para el próximo ciclo');
assert.equal(missingWords(['a', 'b', 'c']), 'a, b y c');

// ── Amounts are cents, never pesos ─────────────────────────────────────────
assert.deepEqual(splitMoney(1845000, 'DOP'), { unit: 'RD$', figure: '18,450' }, '1845000 centavos son RD$ 18,450, no 1.8 millones');
assert.deepEqual(splitMoney(3690000, 'DOP'), { unit: 'RD$', figure: '36,900' });
assert.deepEqual(splitMoney(120000, 'USD'), { unit: 'USD', figure: '1,200' }, 'otra moneda conserva su código');
assert.equal(splitMoney(100, null).figure, 'sin dato', 'sin moneda no hay cifra');

// ── The read line ──────────────────────────────────────────────────────────
const source = { key: 'account', platform: 'micampus', status: 'ok', lastSuccessAt: '2027-01-19T17:48:00.000Z' };
assert.match(readLine(source, new Date(2027, 0, 19, 14, 0)), /^leído hoy, \d{1,2}:48 [ap]\. m\., de MiCampus$/);
assert.match(readAtWords(source, new Date(2027, 0, 19, 14, 0)), /^hoy, \d{1,2}:48 [ap]\. m$/, 'sin el punto de "p. m.": la frase la cierra el bloque de estado');
assert.equal(readAtWords(null, new Date()), undefined);
assert.equal(readLine(null, new Date()), 'Todavía no se ha leído de MiCampus');
assert.equal(readLine({ ...source, lastSuccessAt: null }, new Date()), 'Todavía no se ha leído de MiCampus');

console.log('✓ panel: Dinero, sus seis estados, el orden, la barra de cuotas y el cálculo del estimado');

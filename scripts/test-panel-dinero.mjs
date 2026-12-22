// Dinero over HTTP, against a disposable database with invented rows: the card
// of Hoy and GET /api/panel/dinero. While the account source is switched off
// the answer is `no_data` with its reason, whatever the tables hold. With a
// reading: what is owed by payment and date, the history, and next term as an
// estimate only when real charges and the curriculum give its numbers.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-dinero-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db, clearPersonalData } = await import('../src/db.js');
const { createPanelRouter } = await import('../src/panelApi.js');
const { saveAccount } = await import('../src/peoplesoft/account.js');
const { liftUnverifiedSources } = await import('../src/syncOrchestrator.js');
const { estimateNextTerm, dineroSummary } = await import('../src/shared/panel/finance.ts');

const USER = 1;
const now = Date.parse('2027-01-19T13:50:00-04:00');

const app = express();
app.use((req, res, next) => {
  // The guard and the session are covered by test-panel-api.
  req.userId = USER;
  next();
});
app.use('/api/panel', createPanelRouter({ clock: () => now }));
const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const get = async (route) => (await fetch(`http://127.0.0.1:${server.address().port}/api/panel${route}`)).json();
const card = (hoy) => [...hoy.board.soon, ...hoy.board.later].find((c) => c.key === 'dinero');

const account = {
  charges: [
    { description: 'Cuota 3 de 3', term: '2027-1', dueOn: '2027-02-19', cents: 1845000, currency: 'DOP' },
    { description: 'Cuota 2 de 3', term: '2027-1', dueOn: '2027-01-22', cents: 1845000, currency: 'DOP' },
  ],
  chargesEmpty: false,
  payments: [
    { postedOn: '2026-12-12', description: 'Cuota 1 de 2027-1', cents: 1845000, currency: 'DOP' },
    { postedOn: '2026-09-18', description: 'Cuota 3 de 2026-3', cents: 1760000, currency: 'DOP' },
  ],
  balance: { cents: 3690000, currency: 'DOP' },
};

try {
  // ── The estimate, pure ───────────────────────────────────────────────────
  const base = { charges: account.charges, payments: account.payments, currentTerm: '2027-1', currentCredits: 20, nextTerm: '2027-2', nextCredits: 21 };
  const estimate = estimateNextTerm(base);
  assert.equal(estimate.available, true);
  assert.equal(estimate.basis.from, 'installments', 'a paid installment is rebuilt from "Cuota N de 3"');
  assert.equal(estimate.basis.termTotal, 5535000, '3 x RD$ 18,450');
  assert.equal(estimate.pricePerCredit, 276750, 'the term total over its 20 credits, in cents');
  assert.equal(estimate.total, 276750 * 21);
  assert.deepEqual(estimate.installments, { count: 3, amount: Math.round((276750 * 21) / 3) });
  assert.ok(Number.isInteger(estimate.total) && Number.isInteger(estimate.pricePerCredit), 'cents stay integers');

  const noCurriculum = estimateNextTerm({ ...base, nextCredits: null });
  assert.equal(noCurriculum.available, false);
  assert.deepEqual(noCurriculum.missing, ['los créditos del pénsum para el próximo ciclo'], 'what is missing is named');
  const otherTerm = estimateNextTerm({ ...base, currentTerm: '2026-3' });
  assert.ok(otherTerm.missing.includes('cargos del ciclo en curso en MiCampus'), 'no price without real charges of this term');
  const loose = estimateNextTerm({
    ...base,
    charges: [{ description: 'Matrícula', term: '2027-1', dueOn: '2027-01-22', cents: 100000, currency: 'DOP' }],
  });
  assert.equal(loose.available, false, 'without installments and with payments made, part may be paid: no total');
  const uneven = estimateNextTerm({ ...base, charges: [account.charges[0], { ...account.charges[1], cents: 1 }] });
  assert.ok(uneven.missing.includes('cuotas iguales del ciclo en curso'));

  assert.deepEqual(dineroSummary([]), { owed: 0, currency: null, next: null });
  assert.equal(dineroSummary([account.charges[0], { ...account.charges[1], currency: 'USD' }]).reason, 'monedas_distintas');

  // ── Switched off: no_data with its reason, even with rows ────────────────
  saveAccount(USER, account, now);
  let page = await get('/dinero');
  assert.equal(page.reason, 'sin_verificar');
  assert.match(page.message, /primera lectura en vivo/);
  assert.equal(page.owed, null, 'no amount while the reader is not verified');
  assert.deepEqual(page.due, []);
  assert.equal(page.source, null);
  let hoy = await get('/hoy');
  assert.equal(card(hoy).state, 'no_data');
  assert.equal(card(hoy).summary.owed, null);
  assert.equal(card(hoy).summary.reason, 'sin_verificar');
  assert.equal(card(hoy).payment, false);

  // ── On, never read ───────────────────────────────────────────────────────
  const restore = liftUnverifiedSources(['account']);
  db.exec('DELETE FROM account_balance; DELETE FROM account_charges; DELETE FROM account_payments');
  page = await get('/dinero');
  assert.equal(page.reason, 'sin_lectura', 'never read is not "you owe nothing"');
  assert.equal(page.owed, null);
  assert.equal(card(await get('/hoy')).state, 'first_time');

  // ── On, with a reading ───────────────────────────────────────────────────
  db.prepare("INSERT INTO terms (code, label, start_date, end_date) VALUES ('3010', '2027-1', '2027-01-11', '2027-05-01')").run();
  db.prepare("INSERT INTO terms (code, label, start_date, end_date) VALUES ('3020', '2027-2', '2027-05-17', '2027-08-28')").run();
  for (const [code, credits] of [['TST-201', 4], ['TST-202', 4], ['TST-203', 4], ['TST-204', 4], ['TST-205', 4]]) {
    const course = db.prepare("INSERT INTO courses (code, subject, catalog_nbr, title, credits) VALUES (?, 'TST', ?, ?, ?)").run(code, code.slice(4), code, credits).lastInsertRowid;
    const section = db.prepare("INSERT INTO sections (course_id, term, class_nbr, section, component) VALUES (?, '3010', ?, '01', 'TEO')").run(course, code.slice(4)).lastInsertRowid;
    db.prepare("INSERT INTO enrollments (user_id, term, course_id, section_id, status) VALUES (?, '3010', ?, ?, 'enrolled')").run(USER, course, section);
  }
  saveAccount(USER, account, now);
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, 'account', 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(USER);

  page = await get('/dinero');
  assert.equal(page.reason, undefined);
  assert.deepEqual(page.owed, { cents: 3690000, currency: 'DOP' }, 'what is owed, in cents with its currency');
  assert.equal(page.nothingDue, false);
  assert.deepEqual(
    page.due.map((d) => [d.label, d.dueOn, d.daysLeft, d.cents, d.installment]),
    [
      ['Cuota 2 de 3', '2027-01-22', 3, 1845000, { n: 2, of: 3 }],
      ['Cuota 3 de 3', '2027-02-19', 31, 1845000, { n: 3, of: 3 }],
    ],
    'by date, with the days left'
  );
  assert.deepEqual(page.history.map((h) => h.postedOn), ['2026-12-12', '2026-09-18'], 'history, newest first');
  assert.deepEqual(page.balance, { cents: 3690000, currency: 'DOP' });
  assert.equal(page.source.lastSuccessAt, '2027-01-19 17:48:00', 'it says when it was read, as /notas does');
  assert.ok(page.links.pay.includes('SSF_SS_PMT_FL'), 'paying is a link to MiCampus');
  // No advisement in this database: the estimate names what it lacks.
  assert.equal(page.nextTerm.available, false);
  assert.deepEqual(page.nextTerm.missing, ['los créditos del pénsum para el próximo ciclo']);

  hoy = await get('/hoy');
  const dinero = card(hoy);
  assert.equal(dinero.state, 'ok');
  assert.equal(dinero.payment, true, 'something is due');
  assert.equal(dinero.group, 'soon');
  assert.equal(dinero.daysLeft, 3);
  assert.deepEqual(dinero.summary, {
    owed: 3690000,
    currency: 'DOP',
    next: { label: 'Cuota 2 de 3', amount: 1845000, dueAt: '2027-01-22T23:59:00-04:00' },
  });

  // Nothing due, only because MiCampus said so.
  saveAccount(USER, { ...account, charges: [], chargesEmpty: true }, now);
  page = await get('/dinero');
  assert.deepEqual(page.owed, { cents: 0, currency: null });
  assert.equal(page.nothingDue, true);
  assert.equal(card(await get('/hoy')).payment, false);

  // Erased with the rest of the personal data, sync lines included.
  clearPersonalData(USER);
  for (const table of ['account_charges', 'account_payments', 'account_balance']) {
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, `${table} is erased`);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM sync_log WHERE kind = 'account'").get().n, 0);
  restore();
} finally {
  server.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ panel dinero: off is no_data with its reason, owed by date in cents, an estimate only from real numbers');

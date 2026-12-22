// The account reader against fragments of MiCampus with invented values, served by the
// browser itself: every request to the portal is answered from fixtures/ and
// anything else is refused, so nothing leaves the machine. The page records
// every click, submit and request, and the reader must leave no trace: it only
// opens three summary pages and reads them. An unexpected page is an error that
// names what was missing, never "you owe nothing", and no amount ever reaches
// an error or the sync log.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-account-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { browserLaunchOptions } = await import('../src/browser.js');
const { db } = await import('../src/db.js');
const account = await import('../src/peoplesoft/account.js');
const { parseAmount, dateOrder, declaredDateOrder, toDayKey, PageShapeError } = await import('../src/shared/panel/finance.ts');

const { ACCOUNT_URLS, ACCOUNT_LINKS, fetchAccount, parseChargesDue, parsePaymentHistory, parseAccountBalance, saveAccount, readAccount } = account;
const fixture = (name) => readFile(`fixtures/${name}`, 'utf8');
const UNEXPECTED = '<html><body><h1>Algo distinto</h1><p>Esta no es la página.</p></body></html>';
const NOT_AUTHORIZED = '<html><body><p>You are not authorized for this page.</p></body></html>';

// ── Pure rules first ───────────────────────────────────────────────────────
assert.equal(parseAmount('18,450.00'), 1845000, 'thousands with a comma, cents with a dot');
assert.equal(parseAmount('18.450,00'), 1845000, 'and the other way round');
assert.equal(parseAmount('RD$ 1,350.50'), 135050, 'the currency symbol is not part of the number');
assert.equal(parseAmount('(1,000.00)'), -100000, 'parentheses are a credit');
assert.equal(parseAmount('-25.10'), -2510);
assert.equal(parseAmount('18,450'), 1845000, 'three digits after the separator are thousands');
for (const bad of ['18,45,00', '1.234,567', '18.4', 'abc', '', '1,234.567', '1.234.56']) {
  assert.throws(() => parseAmount(bad), PageShapeError, `"${bad}" is not guessed`);
}
try {
  parseAmount('99,99,99');
} catch (err) {
  assert.ok(!err.message.includes('99'), 'the error never repeats the amount');
}
assert.equal(declaredDateOrder('formato dd/mm/aaaa'), 'DMY');
assert.equal(declaredDateOrder('MM/DD/YYYY'), 'MDY');
assert.equal(declaredDateOrder(null), null);
assert.equal(dateOrder(['22/01/2027', '05/02/2027'], null), 'DMY', 'a 22 first proves day first');
assert.equal(dateOrder(['01/22/2027'], null), 'MDY');
assert.equal(dateOrder(['05/02/2027'], 'MDY'), 'MDY', 'what the page declares wins');
assert.throws(() => dateOrder(['05/02/2027', '03/09/2027'], null), /día\/mes o mes\/día/, 'an ambiguous date is an error');
assert.throws(() => dateOrder(['22/01/2027', '01/22/2027'], null), PageShapeError, 'two orders on one page is an error');
assert.equal(toDayKey('22/01/2027', 'DMY'), '2027-01-22');
assert.throws(() => toDayKey('31/02/2027', 'DMY'), PageShapeError, 'a day that does not exist');

// The parsers, on raw shapes the extractor returns.
const row = (fields, values) => Object.fromEntries(Object.keys(fields).map((name) => [name, { 0: values[name] }]));
assert.throws(
  () => parseChargesDue({ rows: row(account.CHARGE_FIELDS, { dueOn: '01/22/2027', unit: 'PUCMM', amount: '10.00' }) }),
  (err) => err instanceof PageShapeError && err.missing.includes('SSF_DUE_CHRG_VW_CURRENCY_CD$0'),
  'a charge without its currency names the id'
);
assert.throws(
  () => parseChargesDue({ rows: {}, message: 'Ocurrió un error inesperado' }),
  (err) => err instanceof PageShapeError && err.missing.includes(account.ACCOUNT_MESSAGE),
  'a message that is not the empty one is not "nothing due"'
);
assert.throws(() => parseChargesDue({ rows: {}, message: null }), /ni el mensaje de vacío/, 'no rows and no message is an error');
assert.throws(() => parseAccountBalance({ rows: {}, singles: {} }), (err) => err.missing.includes(account.BALANCE_TOTAL));
assert.deepEqual(
  parseAccountBalance({ rows: {}, singles: {}, message: 'You have no outstanding charges at this time.' }),
  { balance: { cents: 0, currency: 'DOP' }, term: null },
  'a zero balance only with the message of MiCampus'
);
const terms = (...due) => ({
  rows: { term: { 0: 'Enero de 2027', 1: 'Septiembre de 2026' }, due: { ...due }, currency: { 0: 'DOP', 1: 'DOP' } },
  singles: { total: '30.00' },
});
assert.equal(parseAccountBalance(terms('30.00', '0.00')).term, 'Enero de 2027', 'one term owes everything: the charges are its own');
assert.equal(parseAccountBalance(terms('10.00', '20.00')).term, null, 'two terms owe: no charge is given a term by guessing');

// 03/02 alone proves nothing: the language of the page decides, or it is an error.
const lone = { rows: row(account.CHARGE_FIELDS, { dueOn: '03/02/2027', unit: 'PUCMM', amount: '10.00', currency: 'DOP' }) };
assert.equal(parseChargesDue({ ...lone, english: true }).charges[0].dueOn, '2027-03-02', 'MiCampus in English writes the month first');
assert.throws(() => parseChargesDue(lone), /día\/mes o mes\/día/);
assert.equal(
  parseChargesDue({ rows: { ...lone.rows, dueOn: { 0: '22/02/2027' } }, english: true }).charges[0].dueOn,
  '2027-02-22',
  'what the dates prove wins over the language'
);
assert.deepEqual(parsePaymentHistory({ rows: {}, message: 'No hay pagos registrados.' }).payments, []);

// ── The reader on a page that records everything ───────────────────────────
const browser = await chromium.launch(await browserLaunchOptions());
const USER = 1;

async function readWith(pages, { timeout = 3000, poke = null } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const actions = [];
  const requests = [];
  await page.exposeFunction('__record', (what) => actions.push(what));
  await page.addInitScript(() => {
    window.__pageActions = { push: (what) => window.__record(what) };
    document.addEventListener('click', (event) => window.__record(`click:${event.target?.id ?? '?'}`), true);
    document.addEventListener('submit', (event) => window.__record(`submit:${event.target?.name ?? '?'}`), true);
    const submit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      window.__record('form.submit()');
      return submit.call(this);
    };
    window.submitAction_win0 = (form, id) => window.__record(`submitAction:${id}`);
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    requests.push({ method: request.method(), url: request.url() });
    const body = pages[request.url()];
    if (body === undefined) return route.abort();
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  });
  try {
    if (poke) {
      await poke(page);
      return { actions, requests };
    }
    return { result: await fetchAccount(page, { userId: USER, timeout }), actions, requests };
  } catch (error) {
    return { error, actions, requests };
  } finally {
    await context.close();
  }
}

const full = {
  [ACCOUNT_URLS.chargesDue]: await fixture('micampus-charges-due.html'),
  [ACCOUNT_URLS.paymentHistory]: await fixture('micampus-payment-history.html'),
  [ACCOUNT_URLS.balance]: await fixture('micampus-account-balance.html'),
};

try {
  // The recorder works: a click on TAPROW is seen. Without this, "no click"
  // below could pass because nothing was being watched.
  const control = await readWith(full, {
    poke: async (page) => {
      await page.goto(ACCOUNT_URLS.paymentHistory);
      await page.click('[id="TAPROW$0"]');
    },
  });
  assert.ok(control.actions.includes('TAPROW$0') && control.actions.includes('click:TAPROW$0'), 'the recorder sees a click');

  const read = await readWith(full);
  assert.equal(read.error, undefined, `the invented account reads: ${read.error?.message}`);
  const { charges, payments, balance, chargesEmpty } = read.result;
  assert.deepEqual(charges, [
    { description: 'Pago a PUCMM', term: 'Enero de 2027', dueOn: '2027-01-22', cents: 1845000, currency: 'DOP' },
    { description: 'Pago a PUCMM', term: 'Enero de 2027', dueOn: '2027-02-19', cents: 1845000, currency: 'DOP' },
  ]);
  assert.equal(chargesEmpty, false);
  assert.deepEqual(payments.map((p) => [p.postedOn, p.description, p.cents]), [
    ['2026-12-12', 'Pago en línea', 1845000],
    ['2026-09-18', 'Pago en caja', 1760000],
  ]);
  assert.deepEqual(balance, { cents: 3690000, currency: 'DOP' });

  // Never a click, a submit, a TAPROW, a Payment, a Direct Deposit or a plan.
  assert.deepEqual(read.actions, [], 'the reader never clicks or submits anything');
  assert.ok(read.requests.every((r) => r.method === 'GET'), 'only GET: no POST to the portal');
  assert.deepEqual(
    [...new Set(read.requests.map((r) => r.url))].sort(),
    Object.values(ACCOUNT_URLS).sort(),
    'only the three summary pages are opened'
  );
  assert.ok(!read.requests.some((r) => r.url === ACCOUNT_LINKS.pay), 'the payment page is a link for the student, never opened');

  // What the panel stores is exactly what was read, in cents.
  saveAccount(USER, read.result, 1000);
  const stored = readAccount(USER);
  assert.equal(stored.charges.length, 2);
  assert.equal(stored.charges[0].cents, 1845000);
  assert.equal(stored.balance.cents, 3690000);
  assert.equal(stored.chargesEmpty, false);

  // "Nothing due" only with MiCampus's own empty message.
  const empty = await readWith({ ...full, [ACCOUNT_URLS.chargesDue]: await fixture('micampus-charges-due-vacio.html') });
  assert.equal(empty.error, undefined, empty.error?.message);
  assert.deepEqual(empty.result.charges, []);
  assert.equal(empty.result.chargesEmpty, true, 'the empty message says nothing is due');
  assert.deepEqual(empty.actions, []);

  // A page that is not the one expected is an error that names what is missing.
  const odd = await readWith({ ...full, [ACCOUNT_URLS.chargesDue]: UNEXPECTED }, { timeout: 1500 });
  assert.ok(odd.error instanceof PageShapeError, 'an unexpected page is an error');
  assert.match(odd.error.message, /Cargos pendientes/);
  assert.ok(odd.error.missing.some((id) => id.startsWith('[id^="DUE$"]')), 'and names the ids it looked for');
  assert.ok(!/no debes|nothing due/i.test(odd.error.message), 'never "you owe nothing"');

  const denied = await readWith({ ...full, [ACCOUNT_URLS.balance]: NOT_AUTHORIZED }, { timeout: 1500 });
  assert.ok(denied.error instanceof PageShapeError);
  assert.match(denied.error.message, /no tienes acceso/, '"not authorized" is said, not read as empty');

  // The amounts never reach the sync log.
  const details = db.prepare("SELECT detail FROM sync_log WHERE kind = 'account'").all().map((r) => r.detail ?? '');
  assert.ok(details.length >= 4, 'every reading left its line');
  for (const detail of details) {
    assert.ok(!/18[,.]?450|36[,.]?900|17[,.]?600|1845000|3690000/.test(detail), 'no amount in the sync log');
  }
  assert.ok(details.some((d) => /SSF_DUE_CHRG_VW_CURRENCY_CD/.test(d)), 'the error line names the missing id');

  // The source never builds or keeps the route with the student's id.
  for (const file of ['src/peoplesoft/account.js', 'src/peoplesoft/evaluations.js']) {
    const source = await readFile(file, 'utf8');
    assert.ok(!/EMPLID|PUC_EVAL_DOC_ALU2/.test(source), `${file} never names the route with the student's id`);
  }
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ account: read in cents, three summary pages and no click, an odd page is an error, no amount in the log');

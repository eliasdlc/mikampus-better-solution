// The professor evaluation reader against a fragment of MiCampus with invented rows,
// served by the browser itself (nothing leaves the machine). It opens the list
// and reads it: it never follows a row's action (VINCULO$N), never submits nor
// declines an evaluation, and never keeps the route with the student's id. An
// unexpected page is an error that names what was missing.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-evaluations-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { browserLaunchOptions } = await import('../src/browser.js');
const { db } = await import('../src/db.js');
const { EVALUATIONS_URL, fetchEvaluations, parseEvaluations, saveEvaluations, readEvaluations } = await import(
  '../src/peoplesoft/evaluations.js'
);
const { PageShapeError } = await import('../src/shared/panel/finance.ts');
const { evaluationState } = await import('../src/shared/panel/procedures.ts');

const USER = 1;
const list = await readFile('fixtures/micampus-evaluations.html', 'utf8');
const EMPTY = `<html><body><div id="win0divPUC_EVA_DOC_ALU$0"><p>No hay evaluaciones disponibles para este ciclo.</p></div></body></html>`;
const UNEXPECTED = '<html><body><h1>Otra página</h1></body></html>';

// ── Pure rules ─────────────────────────────────────────────────────────────
assert.equal(evaluationState('Pendiente'), 'pending');
assert.equal(evaluationState('Completada'), 'done');
assert.equal(evaluationState('Evaluado'), 'done');
assert.equal(evaluationState('No evaluado por decisión'), 'unknown', 'a text mikampus does not know is never counted as done');
assert.throws(
  () => parseEvaluations({ rows: { classNbr: { 0: '1004' }, state: { 0: 'Pendiente' } } }),
  (err) => err.missing.includes('CRSE_CATALOG_COURSE_TITLE_LONG$0'),
  'a row that is not blank and lacks its course is an error'
);
assert.equal(parseEvaluations({ rows: { course: { 0: 'Redes I' } } }).evaluations[0].state, 'unknown', 'no state is not "done"');
assert.throws(
  () => parseEvaluations({ rows: { course: { 0: 'X' }, state: { 0: 'Pendiente' }, closesOn: { 0: '05/02/2027' } } }),
  /día\/mes o mes\/día/,
  'an ambiguous date is an error'
);

// ── The reader on a page that records everything ───────────────────────────
const browser = await chromium.launch(await browserLaunchOptions());

async function readWith(body, { timeout = 3000, poke = null } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const actions = [];
  const requests = [];
  await page.exposeFunction('__record', (what) => actions.push(what));
  await page.addInitScript(() => {
    window.__pageActions = { push: (what) => window.__record(what) };
    document.addEventListener('click', (event) => window.__record(`click:${event.target?.id ?? '?'}`), true);
    document.addEventListener('submit', () => window.__record('submit'), true);
    const submit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      window.__record('form.submit()');
      return submit.call(this);
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    requests.push({ method: request.method(), url: request.url() });
    if (request.url() !== EVALUATIONS_URL) return route.abort();
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  });
  try {
    if (poke) {
      await poke(page);
      return { actions, requests };
    }
    return { result: await fetchEvaluations(page, { userId: USER, timeout }), actions, requests };
  } catch (error) {
    return { error, actions, requests };
  } finally {
    await context.close();
  }
}

try {
  const control = await readWith(list, {
    poke: async (page) => {
      await page.goto(EVALUATIONS_URL);
      await page.click('[id="PUC_EV_DO_H_WRK_SUBMIT_PB"]');
    },
  });
  assert.ok(control.actions.includes('SUBMIT'), 'the recorder sees a click on SUBMIT');

  const read = await readWith(list);
  assert.equal(read.error, undefined, read.error?.message);
  const { evaluations } = read.result;
  assert.deepEqual(
    evaluations.map((e) => [e.course, e.state, e.opensOn, e.closesOn, e.term]),
    [
      ['Redes I', 'pending', '2027-01-11', '2027-01-22', 'Enero de 2027'],
      ['Ética profesional', 'pending', '2027-01-11', '2027-01-22', 'Enero de 2027'],
      ['Bases de datos II', 'done', '2027-01-11', '2027-01-22', 'Enero de 2027'],
    ]
  );

  assert.deepEqual(read.actions, [], 'no click on VINCULO, SUBMIT or NO_EVAL, no submit');
  assert.ok(read.requests.every((r) => r.method === 'GET' && r.url === EVALUATIONS_URL), 'only the list is opened');
  const serialized = JSON.stringify(read.result);
  assert.ok(!/EMPLID|PUC_EVAL_DOC_ALU2|PUC_ID_EVAL/.test(serialized), 'the route with the student id is never kept');
  assert.ok(!/Docente Prueba/.test(serialized), 'the professor name is not read');

  // done_at: when a reading first saw a pending one done; unknown before that.
  saveEvaluations(USER, evaluations, 1000);
  let stored = readEvaluations(USER);
  assert.equal(stored.find((e) => e.course === 'Bases de datos II').doneAt, null, 'done on the first reading: when is unknown');
  saveEvaluations(USER, evaluations.map((e) => ({ ...e, state: 'done', stateText: 'Completada' })), 2000);
  stored = readEvaluations(USER);
  assert.equal(stored.find((e) => e.course === 'Redes I').doneAt, 2000, 'seen pending, then done: done at that reading');
  saveEvaluations(USER, evaluations.map((e) => ({ ...e, state: 'done', stateText: 'Completada' })), 3000);
  assert.equal(readEvaluations(USER).find((e) => e.course === 'Redes I').doneAt, 2000, 'and that date stays');

  const logged = db.prepare("SELECT detail FROM sync_log WHERE kind = 'evaluations'").all().map((r) => r.detail ?? '');
  assert.ok(logged.every((d) => !/EMPLID|ALU2/.test(d)), 'nothing of the route reaches the log');

  const empty = await readWith(EMPTY);
  assert.equal(empty.error, undefined, empty.error?.message);
  assert.deepEqual(empty.result.evaluations, [], 'an empty list only with the portal message');

  const blank = await readWith(await readFile('fixtures/micampus-evaluations-vacia.html', 'utf8'));
  assert.equal(blank.error, undefined, blank.error?.message);
  assert.deepEqual(blank.result.evaluations, [], 'the blank "Pendiente" row MiCampus draws is not an evaluation');

  const odd = await readWith(UNEXPECTED, { timeout: 1500 });
  assert.ok(odd.error instanceof PageShapeError, 'an unexpected page is an error');
  assert.match(odd.error.message, /Evaluación profesoral/);

  const bare = await readWith('<html><body><div id="win0divPUC_EVA_DOC_ALU$0"></div></body></html>', { timeout: 1500 });
  assert.ok(bare.error instanceof PageShapeError, 'a grid with no rows and no message is not "none pending"');
  assert.ok(bare.error.missing.includes('CRSE_CATALOG_COURSE_TITLE_LONG$0'));
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ evaluations: the list is read, no row is followed or submitted, the route with the id is never kept');

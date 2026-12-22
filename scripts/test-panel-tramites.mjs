// Trámites over HTTP, against a disposable database with invented rows: the
// card of Hoy and GET /api/panel/tramites. Only what is pending, by date, with
// what MiCampus says about it, and what is done apart. While the evaluation
// source is switched off it says so, and the holds still show.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-tramites-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db, clearPersonalData } = await import('../src/db.js');
const { createPanelRouter } = await import('../src/panelApi.js');
const { saveEvaluations } = await import('../src/peoplesoft/evaluations.js');
const { liftUnverifiedSources } = await import('../src/syncOrchestrator.js');

const USER = 1;
const now = Date.parse('2027-01-19T13:50:00-04:00');
const app = express();
app.use((req, res, next) => {
  req.userId = USER;
  next();
});
app.use('/api/panel', createPanelRouter({ clock: () => now }));
const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const get = async (route) => (await fetch(`http://127.0.0.1:${server.address().port}/api/panel${route}`)).json();
const card = (hoy) => [...hoy.board.soon, ...hoy.board.later].find((c) => c.key === 'tramites');

const evaluation = (course, state, stateText, closesOn = '2027-01-22') => ({
  classNbr: course.slice(0, 4),
  course,
  component: 'TEO',
  term: '2027-1',
  opensOn: '2027-01-11',
  closesOn,
  state,
  stateText,
});

try {
  db.prepare("INSERT INTO holds (user_id, code, title, description, severity) VALUES (?, 'H1', 'Acta de nacimiento', 'Retención de Registro', 'unknown')").run(USER);
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, 'holds', 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(USER);
  saveEvaluations(USER, [evaluation('Redes I', 'pending', 'Pendiente')], now);

  // ── Switched off ─────────────────────────────────────────────────────────
  let page = await get('/tramites');
  assert.equal(page.evaluations.known, false);
  assert.equal(page.evaluations.reason, 'sin_verificar');
  assert.match(page.evaluations.message, /primera lectura en vivo/);
  assert.deepEqual(page.pending.map((item) => item.kind), ['hold'], 'the holds still show, the evaluation does not');
  assert.equal(page.pending[0].blocksEnrollment, null, '"unknown" is not "does not block"');
  assert.equal(page.pending[0].description, 'Retención de Registro', 'what MiCampus says about it');
  let hoy = await get('/hoy');
  assert.equal(card(hoy).summary.evaluations, null);
  assert.equal(card(hoy).summary.evaluationsReason, 'sin_verificar');

  // ── On, never read: unknown, not "none pending" ──────────────────────────
  const restore = liftUnverifiedSources(['evaluations']);
  page = await get('/tramites');
  assert.equal(page.evaluations.reason, 'sin_lectura');
  assert.equal(card(await get('/hoy')).summary.evaluations, null);

  // ── On, with a reading ───────────────────────────────────────────────────
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, 'evaluations', 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(USER);
  saveEvaluations(
    USER,
    [
      evaluation('Redes I', 'pending', 'Pendiente'),
      evaluation('Ética profesional', 'pending', 'Pendiente'),
      evaluation('Bases de datos II', 'done', 'Completada'),
      evaluation('Métodos numéricos', 'unknown', 'En revisión', '2027-01-29'),
    ],
    now
  );
  page = await get('/tramites');
  assert.equal(page.evaluations.known, true);
  assert.equal(page.sources.evaluations.lastSuccessAt, '2027-01-19 17:48:00');
  assert.deepEqual(page.pending.map((item) => item.kind), ['evaluation', 'evaluation_unknown', 'hold'], 'by date, undated last');
  const [first, unknown] = page.pending;
  assert.deepEqual(first.courses.map((c) => c.course), ['Ética profesional', 'Redes I'], 'one trip to MiCampus, each course named');
  assert.equal(first.dueAt, '2027-01-22T23:59:00-04:00');
  assert.equal(first.daysLeft, 3);
  assert.equal(first.courses[0].stateText, 'Pendiente', 'what MiCampus says');
  assert.equal(unknown.stateText, 'En revisión', 'a state mikampus does not know is shown as MiCampus wrote it');
  assert.deepEqual(page.done, [{ kind: 'evaluation', id: 'evaluation:done', courses: ['Bases de datos II'], doneAt: null }]);

  hoy = await get('/hoy');
  const tramites = card(hoy);
  assert.deepEqual(tramites.summary.evaluations, { pending: 2, dueAt: '2027-01-22T23:59:00-04:00' });
  assert.equal(tramites.daysLeft, 3, 'the card carries the evaluation date');
  assert.equal(tramites.group, 'soon');
  assert.equal(tramites.summary.holds.length, 1);

  // Done after being pending: it moves to done with the moment it was seen.
  const later = now + 60_000;
  saveEvaluations(USER, [evaluation('Redes I', 'done', 'Completada'), evaluation('Ética profesional', 'done', 'Completada')], later);
  page = await get('/tramites');
  assert.deepEqual(page.pending.map((item) => item.kind), ['hold']);
  assert.equal(page.done[0].doneAt, '2027-01-19T13:51:00-04:00');
  assert.deepEqual((await get('/hoy')).board.soon.concat((await get('/hoy')).board.later).find((c) => c.key === 'tramites').summary.evaluations, {
    pending: 0,
    dueAt: null,
  });

  clearPersonalData(USER);
  assert.equal(db.prepare('SELECT count(*) AS n FROM professor_evaluations').get().n, 0, 'erased with the personal data');
  assert.equal(db.prepare("SELECT count(*) AS n FROM sync_log WHERE kind = 'evaluations'").get().n, 0);
  restore();
} finally {
  server.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ panel trámites: only what is pending by date, what MiCampus says, done apart, off says so');

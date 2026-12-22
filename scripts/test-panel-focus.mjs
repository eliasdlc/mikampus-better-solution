// What Ahora keeps between reloads: the task in progress and what was marked
// "Listo" today. It is a mark inside mikampus: nothing here reaches the PVA or
// MiCampus, and the clock is injected so the time a task took is exact.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-focus-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const auth = await import('../src/auth.js');
const { writeCredential } = await import('../src/credentialStore.js');
const { createPanelFocusRouter } = await import('../src/panelFocus.js');

const at = (local) => Date.parse(`${local}:00-04:00`);
let now = at('2027-01-19T13:50');
writeCredential({ username: 'estudiante.prueba', password: 'no-es-real' });

const serverSource = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const guardAt = serverSource.indexOf("app.use('/api', auth.localRequestGuard, auth.authMiddleware);");
const mountAt = serverSource.indexOf("app.use('/api/panel', createPanelFocusRouter());");
assert.ok(guardAt > 0 && mountAt > guardAt, 'el foco se monta en server.js detrás del guard local y la sesión');

const app = express();
app.use(express.json());
app.use('/api', auth.localRequestGuard, auth.authMiddleware);
app.use('/api/panel', createPanelFocusRouter({ clock: () => now }));
const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const base = `http://127.0.0.1:${server.address().port}`;
const sessions = { 1: auth.createSession(1), 2: auth.createSession(2) };

async function call(method, route, { body, user = 1, headers = {}, signedIn = true } = {}) {
  const session = sessions[user];
  const response = await fetch(`${base}/api/panel${route}`, {
    method,
    headers: {
      ...(signedIn ? { cookie: `${auth.SESSION_COOKIE}=${session.token}` } : {}),
      ...(method === 'GET' ? {} : { origin: base, [auth.CSRF_HEADER]: session.csrfToken, 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const pvaState = () =>
  JSON.stringify([
    db.prepare('SELECT COUNT(*) AS n FROM pva_write').get(),
    db.prepare('SELECT COUNT(*) AS n FROM pva_submission').get(),
    db.prepare('SELECT alert_id, delivered_at, kino_at FROM pva_alert ORDER BY alert_id').all(),
  ]);
const caso = { taskKey: 'event:9002', title: 'Taller 3', courseLabel: 'Materia de prueba B' };

try {
  const before = pvaState();

  // ── The same guard and session as every /api route ───────────────────────
  assert.equal((await call('GET', '/ahora', { signedIn: false })).status, 401, 'sin sesión no se lee nada');
  assert.equal((await call('POST', '/ahora/empezar', { body: caso, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call('POST', '/ahora/empezar', { body: caso, headers: { [auth.CSRF_HEADER]: 'otro' } })).status, 403);

  // ── Nothing yet ─────────────────────────────────────────────────────────
  const empty = (await call('GET', '/ahora')).body;
  assert.equal(empty.today, '2027-01-19');
  assert.equal(empty.active, null);
  assert.deepEqual(empty.doneToday, []);

  // ── Start: it survives a reload and counts from the clock ───────────────
  const started = await call('POST', '/ahora/empezar', { body: caso });
  assert.equal(started.status, 200);
  assert.equal(started.body.active.taskKey, 'event:9002');
  assert.equal(started.body.active.startedAt, '2027-01-19T13:50:00-04:00');
  now = at('2027-01-19T14:02');
  const reloaded = (await call('GET', '/ahora')).body;
  assert.equal(reloaded.active.title, 'Taller 3');
  assert.equal(reloaded.active.courseLabel, 'Materia de prueba B');
  assert.equal(reloaded.active.elapsedMinutes, 12, 'el tiempo sigue corriendo aunque se cierre mikampus');
  assert.equal((await call('GET', '/ahora', { user: 2 })).body.active, null, 'lo de una persona no lo ve otra');

  // ── Starting another leaves the first one, there is only one in progress ─
  const second = await call('POST', '/ahora/empezar', { body: { taskKey: 'event:9003', title: 'Informe 1' } });
  assert.equal(second.body.active.taskKey, 'event:9003');
  assert.equal(second.body.active.courseLabel, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM panel_focus WHERE user_id = 1 AND finished_at IS NULL').get().n, 1);

  // ── Listo: how long it took, and it shows in today ──────────────────────
  now = at('2027-01-19T14:40');
  const done = await call('POST', '/ahora/listo');
  assert.equal(done.status, 200);
  assert.equal(done.body.active, null);
  assert.equal(done.body.doneToday.length, 1);
  assert.equal(done.body.doneToday[0].taskKey, 'event:9003');
  assert.equal(done.body.doneToday[0].minutes, 38, 'de las 2:02 a las 2:40');
  assert.equal(done.body.doneToday[0].finishedAt, '2027-01-19T14:40:00-04:00');
  assert.equal((await call('POST', '/ahora/listo')).status, 409, 'no hay nada en curso que marcar');

  // ── Undo: the finish goes back to in progress, the start goes back to nothing
  const undone = await call('POST', '/ahora/deshacer');
  assert.equal(undone.status, 200);
  assert.equal(undone.body.active.taskKey, 'event:9003');
  assert.deepEqual(undone.body.doneToday, []);
  assert.equal(undone.body.active.elapsedMinutes, 38, 'sigue contando desde que empezó');
  const dropped = await call('POST', '/ahora/deshacer');
  assert.equal(dropped.body.active, null, 'deshacer lo que está en curso lo deja sin empezar');
  assert.equal((await call('POST', '/ahora/deshacer')).status, 409, 'ya no hay nada que deshacer');

  // ── What was done yesterday is not today's ──────────────────────────────
  await call('POST', '/ahora/empezar', { body: caso });
  now += 5 * 60_000;
  await call('POST', '/ahora/listo');
  assert.equal((await call('GET', '/ahora')).body.doneToday.length, 1);
  now = at('2027-01-20T09:00');
  const tomorrow = (await call('GET', '/ahora')).body;
  assert.deepEqual(tomorrow.doneToday, [], 'al día siguiente la lista de hoy empieza vacía');
  assert.equal((await call('POST', '/ahora/deshacer')).status, 409, 'lo de ayer ya no se deshace');

  // ── Bad input is refused, nothing is stored ─────────────────────────────
  const rows = () => db.prepare('SELECT COUNT(*) AS n FROM panel_focus').get().n;
  const count = rows();
  for (const body of [
    {},
    { taskKey: 'event:1' },
    { taskKey: '../x', title: 'a' },
    { taskKey: 'event:1', title: '   ' },
    { taskKey: 'event:1', title: 'x'.repeat(201) },
    { taskKey: 'event:1', title: 'a', courseLabel: 7 },
  ]) {
    assert.equal((await call('POST', '/ahora/empezar', { body })).status, 400, JSON.stringify(body));
  }
  assert.equal(rows(), count);

  // ── It is a mark in mikampus: no PVA row moved ──────────────────────────
  assert.equal(pvaState(), before, 'Listo nunca entrega nada ni toca la PVA');
} finally {
  server.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ panel focus: guard y sesión, empezar, recargar, Listo con su tiempo, deshacer y el día');

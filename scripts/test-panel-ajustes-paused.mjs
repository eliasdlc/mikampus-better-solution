// A group turned off in Ajustes: its card on Hoy says it is paused, with the
// switch that paused it and when it was last read, never "failed". Against a
// disposable database; nothing reaches a platform.
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-paused-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const auth = await import('../src/auth.js');
const { writeCredential } = await import('../src/credentialStore.js');
const { createPanelRouter } = await import('../src/panelApi.js');
const orchestrator = await import('../src/syncOrchestrator.js');
const prefs = await import('../src/readingPrefs.js');

const USER = 1;
const now = Date.parse('2027-01-19T13:50:00-04:00');
writeCredential({ username: 'estudiante.prueba', password: 'no-es-real' });
const session = auth.createSession(USER);

// Read well an hour ago; then the student turns the PVA off and a pass runs.
for (const key of ['pvaGrades', 'holds']) {
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, ?, 'ok', '2027-01-19 16:40:00', '2027-01-19 16:48:00')").run(USER, key);
}
const restores = orchestrator.SOURCES.map((source) => orchestrator.setSourceRunner(source.key, async () => ({ detail: 'ok' })));
restores.push(orchestrator.setSessionProbe(() => true), orchestrator.setPvaProbe(() => true));

const app = express();
app.use(express.json());
app.use('/api', auth.localRequestGuard, auth.authMiddleware);
app.use('/api/panel', createPanelRouter({ clock: () => now }));
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (url) => (await fetch(`${base}${url}`, { headers: { cookie: `${auth.SESSION_COOKIE}=${session.token}` } })).json();
const cards = (hoy) => [...hoy.board.soon, ...hoy.board.later];

try {
  const before = cards(await get('/api/panel/hoy')).find((card) => card.key === 'notas');
  assert.notEqual(before.state, 'paused', 'encendida, la tarjeta no dice pausa');
  assert.equal(before.paused, undefined);

  prefs.setReadingGroup('coursework', false);
  await orchestrator.runSync(USER, { force: true });

  const hoy = await get('/api/panel/hoy');
  const notas = cards(hoy).find((card) => card.key === 'notas');
  assert.equal(notas.state, 'paused', 'apagada en Ajustes, la tarjeta dice pausa y no falla');
  assert.deepEqual(notas.paused, { group: 'coursework', label: 'Tareas, cuestionarios y notas' });
  assert.ok(notas.source.readAt, 'conserva cuándo se leyó por última vez');
  const tramites = cards(hoy).find((card) => card.key === 'tramites');
  assert.notEqual(tramites.state, 'paused', 'lo que sigue encendido no se pausa');
  assert.deepEqual(hoy.sources.submissions.paused, { group: 'coursework', label: 'Tareas, cuestionarios y notas' }, 'Esta semana sabe que la PVA está apagada');

  const notasPage = await get('/api/panel/notas');
  assert.equal(notasPage.source.paused.group, 'coursework', 'la página de Notas también lo sabe');

  prefs.setReadingGroup('coursework', true);
  const again = cards(await get('/api/panel/hoy')).find((card) => card.key === 'notas');
  assert.notEqual(again.state, 'paused', 'encenderla quita la pausa');

  // Pagos y trámites also pauses the account once it reads live: Dinero says
  // paused, not "sin dato".
  restores.push(orchestrator.liftUnverifiedSources());
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, 'account', 'ok', '2027-01-19 16:40:00', '2027-01-19 16:48:00')").run(USER);
  prefs.setReadingGroup('payments', false);
  const money = cards(await get('/api/panel/hoy')).find((card) => card.key === 'dinero');
  assert.equal(money.state, 'paused', 'Dinero apagado dice pausa');
  assert.equal(money.paused.group, 'payments');
  const holdsCard = cards(await get('/api/panel/hoy')).find((card) => card.key === 'tramites');
  assert.equal(holdsCard.state, 'paused', 'Trámites también');
  console.log('panel paused card: ok');
} finally {
  server.close();
  for (const restore of restores) restore();
  db.close();
  await rm(dir, { recursive: true, force: true });
}

// "Lo que mikampus lee" (Ajustes, Conexiones): a group the student turns off is
// never read, not even with `force`, and what was read before stays. The
// runners are injected and count their calls: no test opens Chromium or reaches
// a platform.
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-reading-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db, logSync } = await import('../src/db.js');
const auth = await import('../src/auth.js');
const { writeCredential } = await import('../src/credentialStore.js');
const orchestrator = await import('../src/syncOrchestrator.js');
const prefs = await import('../src/readingPrefs.js');
const { readSourceProblems } = await import('../src/sourceHealth.js');

const USER = 1;
const calls = [];
const restores = [];
for (const source of orchestrator.SOURCES) {
  restores.push(
    orchestrator.setSourceRunner(source.key, async () => {
      calls.push(source.key);
      logSync({ userId: source.shared ? null : USER, kind: source.key, status: 'ok' });
      return { detail: 'ok' };
    })
  );
}
// Both sessions are there: a skipped source is skipped by the switch alone.
restores.push(orchestrator.setSessionProbe(() => true));
restores.push(orchestrator.setPvaProbe(() => true));

const PVA_KEYS = orchestrator.SOURCES.filter((source) => source.needsPva).map((source) => source.key);

try {
  // ── The groups ────────────────────────────────────────────────────────────
  assert.deepEqual(
    prefs.READING_GROUPS.map((group) => group.key),
    ['schedule', 'coursework', 'payments'],
    'tres interruptores; el correo y Teams no pasan por el orquestador'
  );
  for (const group of prefs.READING_GROUPS) {
    const keys = prefs.groupSourceKeys(group, orchestrator.SOURCES);
    assert.ok(keys.length > 0, `${group.key} apaga al menos una fuente`);
  }
  assert.deepEqual(prefs.groupSourceKeys(prefs.READING_GROUPS[1], orchestrator.SOURCES).sort(), [...PVA_KEYS].sort(), 'tareas y notas son toda la PVA');
  assert.deepEqual([...prefs.readReadingOff()], [], 'todo se lee de fábrica');

  // A group another one depends on is named before turning it off, with the
  // whole chain, and the dependents pause with it.
  const graph = [
    { key: 'a', label: 'A', dependsOn: [] },
    { key: 'b', label: 'B', dependsOn: ['a'] },
    { key: 'c', label: 'C', dependsOn: ['b'] },
    { key: 'holds', label: 'Holds', dependsOn: [] },
  ];
  const fakeGroups = [
    { key: 'one', label: 'Uno', match: (s) => s.key === 'a' },
    { key: 'two', label: 'Dos', match: (s) => s.key === 'c' },
  ];
  assert.deepEqual(prefs.alsoStops(fakeGroups[0], graph, fakeGroups), ['B', 'Dos'], 'nombra la fuente suelta y el grupo que la necesita');
  assert.deepEqual(prefs.alsoStops(fakeGroups[1], graph, fakeGroups), [], 'nadie depende de C');
  const paused = prefs.pausedSources(graph, new Set(['one']), fakeGroups);
  assert.deepEqual([...paused.keys()].sort(), ['a', 'b', 'c'], 'lo que depende de una fuente apagada tampoco se lee');
  assert.equal(paused.get('c').group, 'one', 'cada pausa dice qué interruptor la causó');

  assert.throws(() => prefs.setReadingGroup('mail', false), /no existe/i, 'solo se apagan los grupos que existen');
  assert.throws(() => prefs.setReadingGroup('schedule', 'no'), /sí o no/i);

  // ── Off is never read, also with force ───────────────────────────────────
  prefs.setReadingGroup('coursework', false);
  assert.deepEqual([...prefs.readReadingOff()], ['coursework']);
  calls.length = 0;
  const forced = await orchestrator.runSync(USER, { force: true });
  for (const key of PVA_KEYS) {
    assert.ok(!calls.includes(key), `${key} no se corre con la PVA apagada, ni con force`);
    const result = forced.find((entry) => entry.key === key);
    assert.equal(result.status, 'skipped', `${key} queda saltada, no en error`);
    assert.equal(result.off, 'coursework', `${key} dice qué interruptor la apagó`);
  }
  assert.ok(calls.includes('mySchedule'), 'lo encendido se sigue leyendo');

  const asked = await orchestrator.runSync(USER, { force: true, keys: ['pvaGrades'] });
  assert.ok(!calls.includes('pvaGrades'), 'pedirla por nombre tampoco la lee');
  assert.equal(asked.find((entry) => entry.key === 'pvaGrades').status, 'skipped');

  // The tick does not count it as due: it would wake every minute for nothing.
  db.prepare('DELETE FROM sync_log').run();
  db.prepare('UPDATE sync_sources SET last_success_at = NULL').run();
  calls.length = 0;
  const tick = await orchestrator.syncTick(USER, { now: Date.now() });
  assert.ok(tick.ran, 'lo encendido vencido sí se lee en el tick');
  for (const key of PVA_KEYS) assert.ok(!calls.includes(key), `${key} no entra al tick`);

  // Turned off while it was old: the student is not told that it stopped updating.
  db.prepare("UPDATE sync_sources SET last_success_at = '2020-01-19T17:48:00.000Z', last_status = 'error' WHERE source_key = 'pvaGrades'").run();
  assert.ok(readSourceProblems(USER).some((problem) => problem.key === 'pvaGrades'), 'sin el tick sí contaría como problema');
  await orchestrator.syncTick(USER, { now: Date.now() });
  assert.ok(!readSourceProblems(USER).some((problem) => problem.key === 'pvaGrades'), 'apagada no es un problema');

  // What was read stays: turning it off writes no error and keeps the success.
  db.prepare("UPDATE sync_sources SET last_success_at = '2027-01-19T17:48:00.000Z', last_error = NULL WHERE source_key = 'pvaGrades'").run();
  await orchestrator.runSync(USER, { force: true, keys: ['pvaGrades'] });
  const row = db.prepare("SELECT last_success_at AS ok, last_error AS error FROM sync_sources WHERE source_key = 'pvaGrades'").get();
  assert.equal(row.ok, '2027-01-19T17:48:00.000Z', 'la última lectura buena se conserva');
  assert.equal(row.error, null, 'apagar no es fallar');

  prefs.setReadingGroup('coursework', true);
  calls.length = 0;
  await orchestrator.runSync(USER, { force: true, keys: ['pvaGrades'] });
  assert.ok(calls.includes('pvaGrades'), 'encenderla vuelve a leerla');

  // ── The route, behind the same guard as every /api ───────────────────────
  writeCredential({ username: 'estudiante.prueba', password: 'no-es-real' });
  const session = auth.createSession(USER);
  const app = express();
  app.use(express.json());
  app.use('/api', auth.localRequestGuard, auth.authMiddleware);
  app.use('/api/reading', prefs.createReadingRouter());
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { cookie: `${auth.SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrfToken, origin: base, 'content-type': 'application/json' };
  try {
    const anon = await fetch(`${base}/api/reading`);
    assert.equal(anon.status, 401, 'sin sesión no se lee');

    const read = await (await fetch(`${base}/api/reading`, { headers })).json();
    assert.deepEqual(read.groups.map((g) => [g.key, g.on]), [['schedule', true], ['coursework', true], ['payments', true]]);
    assert.equal(read.groups[1].from, 'la PVA');
    assert.ok(Array.isArray(read.groups[0].alsoStops));
    assert.deepEqual(read.teams, { saved: false, savedAt: null }, 'sin sesión de Teams guardada, y sin fecha inventada');

    const off = await fetch(`${base}/api/reading`, { method: 'PUT', headers, body: JSON.stringify({ group: 'payments', on: false }) });
    assert.equal(off.status, 200);
    assert.equal((await off.json()).groups[2].on, false);
    assert.deepEqual([...prefs.readReadingOff()], ['payments']);

    const bad = await fetch(`${base}/api/reading`, { method: 'PUT', headers, body: JSON.stringify({ group: 'nada', on: false }) });
    assert.equal(bad.status, 400);
    const noCsrf = await fetch(`${base}/api/reading`, {
      method: 'PUT',
      headers: { ...headers, 'x-csrf-token': 'otro' },
      body: JSON.stringify({ group: 'payments', on: true }),
    });
    assert.equal(noCsrf.status, 403, 'cambiarlo pide el CSRF de la sesión');
  } finally {
    server.close();
  }

  console.log('reading prefs: ok');
} finally {
  for (const restore of restores) restore();
  db.close();
  await rm(dir, { recursive: true, force: true });
}

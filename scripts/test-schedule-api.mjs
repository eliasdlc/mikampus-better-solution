// The web API stops promising what no longer exists (DESIGN.md, Inscripción
// ronda 4): POST /api/schedule is 410 with the sentence the student reads,
// DELETE /api/schedule still clears, POST /api/watch refuses autoEnroll and
// appointmentAt with a 400 that says why, and GET /api/state carries neither.
//
// src/server.js listens and starts the sync loop on import, so the route
// bodies are read as source and the logic they call is run here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-schedule-api-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { db } = await import('../src/db.js');
const scheduler = await import('../src/scheduler.js');

const server = readFileSync(path.join(root, 'src/server.js'), 'utf8');
const route = (method, url) => {
  const start = server.indexOf(`app.${method}('${url}'`);
  assert.ok(start >= 0, `${method.toUpperCase()} ${url} exists`);
  return server.slice(start, server.indexOf('\n});', start));
};

try {
  // ── POST /api/schedule: gone, and says so. ──
  const post = route('post', '/api/schedule');
  assert.match(post, /status\(410\)/, 'POST /api/schedule answers 410');
  assert.match(post, /SCHEDULE_RETIRED_NOTICE/, 'with the sentence the student reads');
  assert.doesNotMatch(post, /scheduleFixedTime/, 'and schedules nothing');
  assert.equal(
    scheduler.SCHEDULE_RETIRED_NOTICE,
    'La inscripción programada ya no existe. Te aviso cuando abra tu cita y la confirmas tú.'
  );

  // ── DELETE /api/schedule: still clears. ──
  assert.match(route('delete', '/api/schedule'), /cancelSchedule/);

  // ── POST /api/watch: nothing ignored in silence. ──
  assert.match(route('post', '/api/watch'), /parseWatchRequest/, 'the route checks its body through parseWatchRequest');
  assert.match(route('post', '/api/watch'), /status\(400\)/);
  for (const body of [{ enabled: true, autoEnroll: true }, { enabled: true, autoEnroll: false }, { enabled: true, appointmentAt: '2027-01-19T08:30:00-04:00' }, { enabled: true, appointmentAt: null }]) {
    assert.throws(() => scheduler.parseWatchRequest(body), /solo avisa.*autoEnroll y appointmentAt/s, `refused: ${JSON.stringify(body)}`);
  }
  assert.deepEqual(scheduler.parseWatchRequest({ enabled: true }), { enabled: true, scope: 'both', intervalMs: undefined });
  assert.deepEqual(scheduler.parseWatchRequest(undefined), { enabled: undefined, scope: 'both', intervalMs: undefined });

  // ── GET /api/state: promises neither. ──
  db.prepare('INSERT INTO watchers (user_id, interval_ms, auto_enroll, appointment_at) VALUES (1, 45000, 1, ?)').run('2027-01-19T08:30:00-04:00');
  const state = scheduler.getState(1);
  assert.equal('schedule' in state, false, 'no schedule in the state');
  for (const key of ['autoEnroll', 'appointmentAt', 'activationOrder', 'queue']) {
    assert.equal(key in state.watcher, false, `no ${key} in the watcher state`);
  }
} finally {
  db.exec('DELETE FROM watchers');
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ API de inscripción: /api/schedule responde 410, /api/watch rechaza lo automático con su motivo, /api/state no lo promete');

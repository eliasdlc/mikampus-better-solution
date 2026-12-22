// El scheduler persistido contra una DB desechable: el watcher vive en una
// tabla y vuelve al arrancar, lo que una versión vieja dejó programado se
// apaga sin dispararse, y el action_log guarda la respuesta literal del
// portal. No toca PeopleSoft: lo que se prueba es la persistencia.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-sched-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { db, logAction, readActions } = await import('../src/db.js');
const scheduler = await import('../src/scheduler.js');

const events = [];
const unsubscribe = scheduler.onEvent((e) => events.push(e));

try {
  // ── There is nothing to schedule any more. ──
  assert.equal(scheduler.scheduleFixedTime, undefined, 'fixed-time enrollment is gone');
  assert.equal('schedule' in scheduler.getState(5), false, 'the state does not promise one');

  // DELETE /api/schedule still clears what an old version left.
  db.prepare('INSERT INTO schedules (user_id, at_iso) VALUES (5, ?)').run(new Date(Date.now() + 2 * 3600_000).toISOString());
  scheduler.cancelSchedule(5);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schedules').get().n, 0, 'cancelar borra la fila');

  // ── Restauración: el watcher vuelve; lo programado se apaga, no se dispara. ──
  const futuro = new Date(Date.now() + 3600_000).toISOString();
  const viejo = new Date(Date.now() - 2 * 3600_000).toISOString();

  db.prepare('INSERT INTO schedules (user_id, at_iso) VALUES (7, ?)').run(futuro);
  db.prepare("INSERT INTO schedules (user_id, at_iso, state) VALUES (8, ?, 'missed')").run(viejo);
  db.prepare("INSERT INTO schedules (user_id, at_iso, state) VALUES (10, ?, 'submitting')").run(viejo);
  db.prepare('INSERT INTO watchers (user_id, interval_ms) VALUES (9, 3600000)').run();

  const restored = scheduler.restoreTimers();
  assert.equal(restored.watchers, 1, 'el watcher persiste el reinicio');
  assert.equal(restored.retired, 1, 'only the pending schedule needed turning off');
  assert.equal(db.prepare('SELECT state FROM schedules WHERE user_id = 7').get().state, 'retired');
  assert.equal(db.prepare('SELECT state FROM schedules WHERE user_id = 8').get().state, 'missed', 'a settled row stays as it was');
  assert.equal(db.prepare('SELECT state FROM schedules WHERE user_id = 10').get().state, 'uncertain', 'a submit cut by a crash is reconciled, never resent');
  assert.ok(scheduler.getState(9).watcher, 'el watcher restaurado queda activo');

  // El aviso lleva userId: el SSE de otro usuario no lo ve.
  const aviso = events.find((e) => e.type === 'notice' && e.body === scheduler.SCHEDULE_RETIRED_NOTICE);
  assert.equal(aviso.userId, 7);

  // ── action_log: la respuesta literal del portal, por usuario. ──
  logAction({ userId: 5, action: 'enroll', detail: 'ICC ICC301-101 (4521)', response: 'Error: Class 4521 is full', ok: false });
  logAction({ userId: 5, action: 'drop', detail: 'FIS-139 (1930)', response: 'baja confirmada', ok: true });
  logAction({ userId: 6, action: 'enroll', detail: 'MAT-241', response: 'Success: enrolled', ok: true });

  const mias = readActions(5);
  assert.equal(mias.length, 2, 'cada usuario ve solo sus acciones');
  assert.equal(mias[0].action, 'drop', 'la más reciente primero');
  assert.equal(mias[1].portalResponse, 'Error: Class 4521 is full', 'la respuesta del portal va literal');
  assert.equal(mias[1].ok, false);
  assert.equal(readActions(6).length, 1);
} finally {
  for (const userId of [7, 8, 10]) scheduler.cancelSchedule(userId);
  scheduler.stopWatcher(9);
  unsubscribe();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ scheduler persistido: el watcher sobrevive reinicios, lo programado se apaga, action_log con respuesta literal');

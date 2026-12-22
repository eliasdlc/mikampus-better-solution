// Contrato de las piezas que completan L4: un cupo abierto se avisa a cada
// dueño y no inscribe a nadie, y la alerta independiente al operador. No abre
// Chromium ni toca el portal real.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-phase4-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_SILENT = '1';
process.env.SYNC_TERM = '1930';

const { db } = await import('../src/db.js');
const { saveSection } = await import('../src/peoplesoft/catalog.js');
const { scrapedSectionSchema } = await import('../src/shared/schemas.ts');
const { writeCredential } = await import('../src/credentialStore.js');
const scheduler = await import('../src/scheduler.js');
const enrollments = await import('../src/enrollments.js');
const operator = await import('../src/operatorNotify.js');

const section = (status) =>
  scrapedSectionSchema.parse({
    courseCode: 'ICC-321', subject: 'ICC', catalogNbr: '321', title: 'ICC-321', career: 'GRDO', term: '1930',
    classNbr: '1000', section: '001', component: 'LEC', meetings: [], seats: { status, open: status === 'open' ? 1 : 0, capacity: 30, waitTotal: 0 },
  });

try {
  saveSection(section('closed'));
  for (const userId of [1, 2]) {
    db.prepare(`INSERT INTO cart_rows (user_id, idx, class_label, course_code, title, class_nbr, status)
                VALUES (?, 0, 'ICC-321', 'ICC-321', 'ICC-321', '1000', 'closed')`).run(userId);
  }
  writeCredential({ username: 'operator', password: 'secret' });
  // Two watchers on the same section, in the old FIFO order.
  db.prepare(`INSERT INTO watchers (user_id, interval_ms, activation_order)
              VALUES (1, 45000, 20), (2, 45000, 10)`).run();

  const calls = [];
  const events = [];
  const unsubscribe = scheduler.onEvent((event) => events.push(event));
  enrollments.sealEnrollmentPortal((name, userId) => calls.push(`${name} ${userId}`));
  const restoreScanner = scheduler.setSharedWatcherScanner(async () => saveSection(section('open')));
  try {
    await scheduler.runSharedWatcherTick();
  } finally {
    restoreScanner();
    unsubscribe();
  }
  assert.deepEqual(calls, [], 'un asiento abierto no inscribe a nadie');
  await assert.rejects(enrollments.enrollmentPortal.submit(1, {}));
  assert.deepEqual(calls, ['submit 1'], 'la lista vacía de arriba prueba algo: un envío sí se habría anotado');
  assert.deepEqual(
    events.filter((event) => event.type === 'notice' && /Apareció cupo/.test(event.title)).map((event) => event.userId).sort(),
    [1, 2],
    'cada dueño recibe el aviso para confirmar'
  );
  assert.equal('queue' in scheduler.getState(1).watcher, false, 'no hay fila de inscripción que mostrar');

  let alerts = 0;
  const restoreTransport = operator.setOperatorTransport(async () => {
    alerts++;
    return true;
  });
  try {
    await operator.reportOperatorFailure('watcher:ICC-321', 'timeout');
    await operator.reportOperatorFailure('watcher:ICC-321', 'timeout');
    await operator.reportOperatorFailure('watcher:ICC-321', 'timeout');
    assert.equal(alerts, 1, 'el operador recibe el tercer fallo consecutivo');
    operator.reportOperatorSuccess('watcher:ICC-321');
    await operator.reportOperatorFailure('watcher:ICC-321', 'timeout');
    assert.equal(alerts, 1, 'un éxito reinicia el contador de fallos');
  } finally {
    restoreTransport();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ fase 4: el cupo abierto se avisa sin inscribir, y fallback del operador');

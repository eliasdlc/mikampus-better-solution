// A database saved by the version that could enroll by itself never enrolls
// after the update. Its fixed-time schedule and its automatic watcher are
// turned off once on start, the student gets one notice that says so, and
// moving the clock past the hour calls nothing.
//
// Everything here is invented and nothing opens Chromium: the seat scan and
// the portal submit are both replaced.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mock } from 'node:test';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-no-auto-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_SILENT = '1';
process.env.SYNC_TERM = '1930';

const NOTICE = 'La inscripción programada ya no existe. Te aviso cuando abra tu cita y la confirmas tú.';

const { db } = await import('../src/db.js');
const { writeCredential } = await import('../src/credentialStore.js');
const { saveSection } = await import('../src/peoplesoft/catalog.js');
const { scrapedSectionSchema } = await import('../src/shared/schemas.ts');
const scheduler = await import('../src/scheduler.js');
const enrollments = await import('../src/enrollments.js');

const section = (status) =>
  scrapedSectionSchema.parse({
    courseCode: 'ICC-321', subject: 'ICC', catalogNbr: '321', title: 'ICC-321', career: 'GRDO', term: '1930',
    classNbr: '1000', section: '001', component: 'LEC', meetings: [],
    seats: { status, open: status === 'open' ? 1 : 0, capacity: 30, waitTotal: 0 },
  });

const start = Date.parse('2027-01-19T05:50:00.000-04:00');
const fireAt = new Date(start + 10 * 60_000).toISOString();
const appointment = new Date(start - 60_000).toISOString();

const events = [];
const unsubscribe = scheduler.onEvent((event) => events.push(event));
const submitted = [];
const restoreSubmitter = enrollments.setEnrollmentSubmitter(async (userId) => {
  submitted.push(userId);
  return { ok: true, results: [{ success: true, classLabel: 'ICC-321', message: 'Success' }] };
});
let open = false;
// setImmediate is not mocked: it lets every pending scan and notice finish.
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
const restoreScanner = scheduler.setSharedWatcherScanner(async () => saveSection(section(open ? 'open' : 'closed')));

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: start });

try {
  // ── What the previous version left on disk. ──
  saveSection(section('closed'));
  db.prepare(`INSERT INTO cart_rows (user_id, idx, class_label, course_code, title, class_nbr, status)
              VALUES (1, 0, 'ICC-321', 'ICC-321', 'ICC-321', '1000', 'closed')`).run();
  db.prepare('INSERT INTO schedules (user_id, at_iso) VALUES (1, ?)').run(fireAt);
  db.prepare(`INSERT INTO watchers (user_id, interval_ms, auto_enroll, activation_order, appointment_at)
              VALUES (1, 45000, 1, 1, ?)`).run(appointment);
  writeCredential({ username: 'operator', password: 'test-only' });

  // ── Start. ──
  const restored = scheduler.restoreTimers();
  assert.ok(!restored.schedules, 'no fixed-time schedule is armed');
  assert.equal(db.prepare('SELECT state FROM schedules WHERE user_id = 1').get().state, 'retired', 'the schedule row is turned off, not deleted');
  const watcher = db.prepare('SELECT auto_enroll, appointment_at, status FROM watchers WHERE user_id = 1').get();
  assert.equal(watcher.auto_enroll, 0, 'the watcher stops enrolling');
  assert.equal(watcher.status, 'running', 'it keeps reading seats and notifying');
  assert.equal(watcher.appointment_at, appointment, 'the saved appointment stays on disk so the change can be undone');
  assert.equal(scheduler.getState(1).schedule, undefined, 'the state no longer promises a schedule');

  const notices = () => events.filter((event) => event.type === 'notice' && event.body === NOTICE);
  assert.equal(notices().length, 1, 'the student gets one notice that says it plainly');
  assert.equal(notices()[0].userId, 1);

  // The watcher's first reading on start (seat still closed) finishes first.
  await settle();

  // ── Past the hour, with a seat opening in the student's own section. ──
  open = true;
  mock.timers.tick(30 * 60_000);
  await scheduler.runSharedWatcherTick();
  await settle();

  assert.deepEqual(submitted, [], 'nothing reached the enrollment runner');
  assert.ok(
    events.some((event) => event.type === 'notice' && /Apareció cupo/.test(event.title) && /confirm/.test(event.body)),
    'the open seat is still announced, for the student to confirm'
  );

  // ── Once: a second start says nothing new. ──
  scheduler.restoreTimers();
  assert.equal(notices().length, 1, 'the notice is not repeated on every start');
} finally {
  mock.timers.reset();
  restoreScanner();
  restoreSubmitter();
  unsubscribe();
  scheduler.stopWatcher(1);
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ sin inscripción automática: lo programado y el watcher viejo se apagan una vez, con un aviso, y nada se envía');

// Avisos, who interrupts (src/notify.js deliveryFor): the digest and the three
// notices apart interrupt; what the student turned on by hand (class
// reminders, PVA alerts, a seat watch and a scheduled enrollment) keeps
// interrupting as before; everything else the agent notices goes only to the
// in-app feed and the digest. External channels get only what interrupts.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-digest-routing-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const { deliveryFor, notifyFromEvent } = await import('../src/notify.js');
const { readFeed } = await import('../src/notifications.js');

try {
  const notice = (key, extra = {}) => ({ type: 'notice', title: `t ${key}`, key, ...extra });
  const route = (key, extra) => deliveryFor({ key, ...extra });

  // Avisos.
  assert.equal(route('digest:2027-01-19'), 'interrupt');
  assert.equal(route('aviso:pago:1'), 'interrupt');

  // Turned on by hand: exactly as before.
  for (const key of ['class-reminder:2027-01-19:1001:08:00', 'pva:tarea_nueva:x', 'watcher-seat-open:TST-101:1001', 'watcher-course-error:TST-101', 'enroll-ok:TST', 'enroll-lost:TST', 'schedule-fire-error', 'schedule-missed:x']) {
    assert.equal(route(key), 'interrupt', key);
  }

  // The rest: the feed and the digest. A sync failure, a stale source, a grade
  // that came out (with its value in the title) and a notice with no key.
  for (const key of ['source-health:pva', 'grade:3010:TST-101:A', 'catalog-cron-error:TST', 'notice:Catálogo actualizado', 'drop:3010:TST-101']) {
    assert.equal(route(key), 'feed', key);
  }
  assert.equal(route('source-health:pva', { urgency: 'critical' }), 'feed', 'an error stops interrupting too');

  // In the feed, never on the screen or outside.
  const quiet = notifyFromEvent(notice('grade:3010:TST-101:A', { title: 'Se publicó tu nota de TST-101: A' }), Date.now());
  assert.equal(quiet.delivery, 'feed');
  assert.equal(readFeed(1)[0].key, 'grade:3010:TST-101:A', 'it is still written to the feed');
  const loud = notifyFromEvent(notice('aviso:pago:1'), Date.now());
  assert.equal(loud.delivery, 'interrupt');

  console.log('✓ avisos: the digest and the three interrupt, what was turned on by hand stays, the rest goes to the feed');
} finally {
  await rm(dir, { recursive: true, force: true });
}

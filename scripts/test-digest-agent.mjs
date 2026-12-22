// Avisos in the agent (src/digest.js and src/digestApi.js), against a
// disposable database with invented rows and an injected clock: the digest goes
// out once a day at its hour, survives a restart, is skipped after noon, the
// three notices go once per thing and date, and nothing that reaches an external
// channel carries a grade value or an amount. No real notification is sent
// (MIKAMPUS_SILENT) and no platform is reached.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-digest-agent-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const digest = await import('../src/digest.js');
const { createDigestRouter } = await import('../src/digestApi.js');
const { notifyFromEvent } = await import('../src/notify.js');
const channels = await import('../src/channels.js');
const { readFeed } = await import('../src/notifications.js');

const at = (local) => Date.parse(`${local}:00-04:00`);
const s = (local) => Math.floor(at(local) / 1000);
const USER = 1;
const T = s('2027-01-10T00:00');

// ── Invented data: Tuesday 19 January 2027, two classes, one task due ──────
db.prepare("INSERT INTO terms (code, label, start_date, end_date) VALUES ('3010', '2027-1', '2027-01-11', '2027-05-01')").run();
const course = (code, title) =>
  db.prepare("INSERT INTO courses (code, subject, catalog_nbr, title) VALUES (?, 'TST', ?, ?)").run(code, code.slice(4), title).lastInsertRowid;
const section = (courseId, nbr, meetings) => {
  const id = db
    .prepare("INSERT INTO sections (course_id, term, class_nbr, section, component, meetings) VALUES (?, '3010', ?, '01', 'TEO', ?)")
    .run(courseId, nbr, JSON.stringify(meetings)).lastInsertRowid;
  db.prepare("INSERT INTO enrollments (user_id, term, course_id, section_id, status) VALUES (?, '3010', ?, ?, 'enrolled')").run(USER, courseId, id);
};
section(course('TST-101', 'Redes de prueba'), '1001', [{ days: ['Tu'], start: '08:00', end: '10:00', room: 'A-101' }]);
section(course('TST-102', 'Ética de prueba'), '1002', [{ days: ['Tu'], start: '16:00', end: '18:00', room: 'B-110' }]);
db.prepare('INSERT INTO pva_course (course_id, user_id, shortname, fullname, first_seen_at, last_seen_at) VALUES (502, ?, ?, ?, ?, ?)').run(USER, 'P-502', 'Ética de prueba', T, T);
db.prepare(
  `INSERT INTO pva_calendar_event (event_id, user_id, course_id, cmid, modulename, eventtype, normalised_eventtype, name,
     activityname, timestart, timesort, timeusermidnight, timemodified, payload_hash, first_seen_at, last_seen_at)
   VALUES (9002, ?, 502, 702, 'assign', 'due', 'course', 'Taller 3', 'Taller 3', ?, ?, ?, ?, 'h', ?, ?)`
).run(USER, s('2027-01-19T23:59'), s('2027-01-19T23:59'), s('2027-01-19T00:00'), T, T, T);
db.prepare(
  `INSERT INTO pva_assignment (assignment_id, user_id, cmid, course_id, name, duedate, cutoffdate, remote_timemodified, fetched_at)
   VALUES (802, ?, 702, 502, 'Taller 3', ?, NULL, ?, ?)`
).run(USER, s('2027-01-19T23:59'), T, T);
db.prepare(
  "INSERT INTO pva_submission (assignment_id, attemptnumber, user_id, status, grading_status, timemodified, fetched_at) VALUES (802, 0, ?, 'new', 'notgraded', NULL, ?)"
).run(USER, T);
// A grade that came out yesterday, with a value that must never leave.
db.prepare(
  `INSERT INTO pva_grade_item (item_id, user_id, course_id, itemtype, iteminstance, cmid, itemname, grademin, grademax, sort_index, first_seen_at, last_seen_at)
   VALUES (2, ?, 502, 'mod', 2, NULL, 'Quiz 1', 0, 15, 2, ?, ?)`
).run(USER, T, T);
db.prepare("INSERT INTO pva_grade_change (item_id, kind, new_raw_src, detected_at) VALUES (2, 'published', '13.75', ?)").run(s('2027-01-18T19:12'));
for (const kind of ['mySchedule', 'pvaCalendar', 'pvaSubmissions', 'pvaGrades']) {
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, ?, 'ok', ?, ?)").run(USER, kind, '2027-01-19 10:40:00', '2027-01-19 10:48:00');
}

// Every notice goes through the real policy; external channels are caught here.
const outside = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  outside.push(String(init?.body ?? ''));
  return new Response('ok', { status: 200 });
};
const channelId = channels.saveChannel({ kind: 'webhook', destination: 'https://hooks.example.invalid/mikampus' });
channels.setChannelEnabled(channelId, true);
const emitted = [];
const emit = (event) => {
  emitted.push(event);
  notifyFromEvent(event, clockNow);
};
let clockNow = 0;
const tick = async (local, extra = {}) => {
  clockNow = at(local);
  return digest.runDigestTick(USER, { now: clockNow, emit, ...extra });
};
const digests = () => emitted.filter((event) => event.key.startsWith('digest:'));

try {
  // ── Defaults ─────────────────────────────────────────────────────────────
  assert.deepEqual(digest.avisoSettings(), { time: '07:00', digestEnabled: true, apartEnabled: true });

  // ── Once a day, at its hour ─────────────────────────────────────────────
  await tick('2027-01-19T06:59');
  assert.equal(digests().length, 0, 'before the hour nothing goes out');
  const first = await tick('2027-01-19T07:00');
  assert.equal(first.digest.title, 'Martes 19: 2 clases por delante y 1 entrega');
  assert.deepEqual(first.digest.lines, [
    'Redes de prueba a las 8:00 a. m. y Ética de prueba a las 4:00 p. m. Taller 3 vence hoy, 11:59 p. m.',
    'Desde ayer: nota nueva en Quiz 1.',
  ]);
  await tick('2027-01-19T07:01');
  assert.equal(digests().length, 1, 'once a day');

  // A restart: the module is loaded again and reads what went out from the database.
  const again = await import(`../src/digest.js?restart=${Date.now()}`);
  clockNow = at('2027-01-19T09:00');
  await again.runDigestTick(USER, { now: clockNow, emit });
  assert.equal(digests().length, 1, 'a restart never sends it twice');
  assert.equal(again.lastDigest().day, '2027-01-19');

  // The laptop slept through Wednesday's hour and woke after noon: skipped, not piled up.
  await tick('2027-01-20T13:00');
  assert.equal(digests().length, 1, 'after noon the day is skipped');
  // It woke at 10:00 on Thursday: still useful.
  await tick('2027-01-21T10:00');
  assert.equal(digests().length, 2);
  assert.equal(digests()[1].key, 'digest:2027-01-21');

  // Off: nothing goes out, and the page keeps the last one.
  digest.setAvisoSettings({ digestEnabled: false });
  await tick('2027-01-22T07:00');
  assert.equal(digests().length, 2);
  digest.setAvisoSettings({ digestEnabled: true, time: '06:30' });
  await tick('2027-01-23T06:30');
  assert.equal(digests().length, 3, 'the chosen hour, on a Saturday too');
  assert.throws(() => digest.setAvisoSettings({ time: '25:00' }), /HH:MM/);

  // ── The three apart, with an invented payment date ───────────────────────
  // The payment date comes from the Dinero card of Hoy; until its reader lands
  // the card has none, so the board is invented here.
  let payDue = '2027-01-24T23:59:00-04:00';
  const fakePanel = express.Router();
  fakePanel.get('/hoy', (req, res) =>
    res.json({
      agenda: [],
      week: { days: [{ items: [{ kind: 'quiz', id: 'q1', title: 'Cuestionario 1', courseLabel: null, dueAt: '2027-01-24T20:00:00-04:00', cutoffAt: null, attempts: null }] }] },
      board: {
        soon: [
          { key: 'dinero', dueAt: payDue, summary: { owed: 1845000, currency: 'DOP', next: { label: 'Cuota 2 de 3', amount: 1845000, dueAt: payDue } } },
          { key: 'inscripcion', dueAt: null, summary: { window: { termCode: '3020', startsAt: '2027-01-25', endsAt: '2027-01-27', precision: 'date' } } },
        ],
        later: [],
      },
    })
  );
  fakePanel.get('/cambios', (req, res) => res.json({ items: [] }));
  const apart = () => emitted.filter((event) => event.key.startsWith('aviso:')).map((event) => event.key);

  await tick('2027-01-23T22:00', { router: fakePanel });
  assert.deepEqual(apart(), [], 'more than 24 h before the payment: nothing');
  await tick('2027-01-24T06:30', { router: fakePanel });
  assert.deepEqual(apart(), [`aviso:pago:${Date.parse(payDue)}`, 'aviso:cita:3020:2027-01-25:antes']);
  await tick('2027-01-24T08:00', { router: fakePanel });
  assert.equal(apart().length, 2, 'once per thing and date');
  payDue = '2027-01-25T12:00:00-04:00';
  await tick('2027-01-24T20:00', { router: fakePanel });
  assert.equal(apart().length, 3, 'the date moved: once more');
  await tick('2027-01-25T06:30', { router: fakePanel });
  assert.equal(apart().at(-1), 'aviso:cita:3020:2027-01-25:abre');
  assert.ok(!apart().some((key) => key.startsWith('aviso:quiz')), 'attempts unknown: no quiz notice');

  // ── Nothing outside carries a grade value or an amount ───────────────────
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(outside.length >= 5, 'the digest and the notices reached the enabled channel');
  for (const payload of outside) {
    assert.doesNotMatch(payload, /13[.,]75|18[,.]?450|1845000|RD\$|DOP/, `sent outside: ${payload}`);
  }
  // What the agent notices on its own goes to the feed, never outside.
  const before = outside.length;
  emit({ type: 'notice', userId: USER, title: 'Se publicó tu nota de TST-101: A', body: 'x', key: 'grade:3010:TST-101:A' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(outside.length, before, 'a feed-only notice never leaves the laptop');
  assert.ok(readFeed(USER).some((row) => row.key === 'grade:3010:TST-101:A'));

  // ── The page ─────────────────────────────────────────────────────────────
  const serverSource = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const guardAt = serverSource.indexOf("app.use('/api', auth.localRequestGuard, auth.authMiddleware);");
  const mountAt = serverSource.indexOf("app.use('/api/avisos', createDigestRouter());");
  assert.ok(guardAt > 0 && mountAt > guardAt, 'Avisos is mounted behind the local guard and the session');
  assert.match(serverSource, /startDigestClock\(LOCAL_USER_ID\)/, 'the agent starts the digest clock');

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.userId = USER;
    next();
  });
  app.use('/api/avisos', createDigestRouter({ clock: () => at('2027-01-25T09:00') }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/avisos`;
  try {
    const view = await (await realFetch(base)).json();
    assert.equal(view.digest.state, 'sent', 'the last real digest');
    assert.equal(view.digest.day, '2027-01-25', 'the last one that went out, the morning of the 25th');
    assert.equal(view.settings.time, '06:30');
    assert.deepEqual(view.apart.quiz, { known: false }, 'attempts are not in the database: it cannot warn yet');
    assert.equal(view.apart.payment.known, false, 'no payment date in the database yet');

    const bad = await realFetch(base, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ time: '7am' }) });
    assert.equal(bad.status, 400);
    const unknown = await realFetch(base, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grades: true }) });
    assert.equal(unknown.status, 400);
    const saved = await (await realFetch(base, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ time: '07:15', apartEnabled: false }) })).json();
    assert.deepEqual(saved.settings, { time: '07:15', digestEnabled: true, apartEnabled: false });

    // With no digest ever sent, the page shows what it would say, said as such.
    db.prepare("DELETE FROM app_meta WHERE key = 'avisos.lastDigest'").run();
    const preview = await (await realFetch(base)).json();
    assert.equal(preview.digest.state, 'preview');
    assert.equal(preview.digest.sentAt, null);
    assert.match(preview.digest.title, /^Lunes 25: /);
  } finally {
    server.closeAllConnections();
    server.close();
  }

  console.log('✓ avisos in the agent: once a day at its hour, after a restart and a sleep; the three once per date; nothing outside with a grade or an amount');
} finally {
  globalThis.fetch = realFetch;
  await rm(dir, { recursive: true, force: true });
}

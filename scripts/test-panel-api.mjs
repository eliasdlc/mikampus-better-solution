// The panel API over HTTP, against a disposable database with invented rows:
// the same guard and session check as every /api route, Hoy, Cambios with a
// date that moves between two reads, Notas and the visible cards. Nothing
// here reaches a platform, and opening a change never touches a pva_* row.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-api-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const auth = await import('../src/auth.js');
const { writeCredential } = await import('../src/credentialStore.js');
const { createPanelRouter } = await import('../src/panelApi.js');

const at = (local) => Date.parse(`${local}:00-04:00`);
const s = (local) => Math.floor(at(local) / 1000);
const USER = 1;
let now = at('2027-01-19T13:50');

// ── Invented data: one term, three classes, four PVA tasks, two courses ─────
writeCredential({ username: 'estudiante.prueba', password: 'no-es-real' });
db.prepare("INSERT INTO terms (code, label, start_date, end_date) VALUES ('3010', '2027-1', '2027-01-11', '2027-05-01')").run();
const course = (code, title) =>
  db.prepare("INSERT INTO courses (code, subject, catalog_nbr, title) VALUES (?, 'TST', ?, ?)").run(code, code.slice(4), title).lastInsertRowid;
const section = (courseId, nbr, meetings) => {
  const id = db
    .prepare("INSERT INTO sections (course_id, term, class_nbr, section, component, meetings) VALUES (?, '3010', ?, '01', 'TEO', ?)")
    .run(courseId, nbr, JSON.stringify(meetings)).lastInsertRowid;
  db.prepare("INSERT INTO enrollments (user_id, term, course_id, section_id, status) VALUES (?, '3010', ?, ?, 'enrolled')").run(USER, courseId, id);
  return id;
};
const a = course('TST-101', 'Materia de prueba A');
const b = course('TST-102', 'Materia de prueba B');
const c = course('TST-103', 'Materia de prueba C');
section(a, '1001', [{ days: ['Tu', 'Th'], start: '08:00', end: '10:00', room: 'A-101' }]);
const sectionB = section(b, '1002', [{ days: ['Tu'], start: '13:00', end: '15:00', room: 'B-110' }]);
section(c, '1003', [{ days: ['Tu'], start: '16:00', end: '18:00', room: 'A-102' }]);
db.prepare("INSERT INTO sections (course_id, term, class_nbr, section, component, meetings) VALUES (?, '3010', '1004', '02', 'TEO', ?)").run(
  c,
  JSON.stringify([{ days: ['Tu'], start: '11:00', end: '12:00', room: 'Z-1' }])
);
db.prepare(
  "INSERT INTO enrollments (user_id, term, course_id, section_id, status) VALUES (?, '3010', ?, last_insert_rowid(), 'dropped')"
).run(USER, c);

const T = s('2027-01-10T00:00');
for (const [id, name] of [
  [501, 'Materia de prueba A'],
  [502, 'Materia de prueba B'],
]) {
  db.prepare('INSERT INTO pva_course (course_id, user_id, shortname, fullname, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    USER,
    `P-${id}`,
    `P-${id} - ${name}`, // the PVA repeats the code inside the name
    T,
    T
  );
}
const event = (id, courseId, cmid, name, due, { type = 'due', module = 'assign' } = {}) =>
  db
    .prepare(
      `INSERT INTO pva_calendar_event (event_id, user_id, course_id, cmid, modulename, eventtype, normalised_eventtype, name,
         activityname, timestart, timesort, timeusermidnight, timemodified, payload_hash, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, 'course', ?, ?, ?, ?, ?, ?, 'h', ?, ?)`
    )
    .run(id, USER, courseId, cmid, module, type, name, name, s(due), s(due), s(due.slice(0, 10) + 'T00:00'), T, T, T);
const assignment = (id, courseId, cmid, name, due, status, { cutoff = null, modified = null } = {}) => {
  db.prepare(
    `INSERT INTO pva_assignment (assignment_id, user_id, cmid, course_id, name, duedate, cutoffdate, remote_timemodified, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, USER, cmid, courseId, name, s(due), cutoff ? s(cutoff) : null, T, T);
  db.prepare(
    `INSERT INTO pva_submission (assignment_id, attemptnumber, user_id, status, grading_status, timemodified, fetched_at)
     VALUES (?, 0, ?, ?, 'notgraded', ?, ?)`
  ).run(id, USER, status, modified ? s(modified) : null, T);
};
event(9001, 501, 701, 'Foro 1', '2027-01-19T09:00');
assignment(801, 501, 701, 'Foro 1', '2027-01-19T09:00', 'submitted', { modified: '2027-01-19T08:52' });
event(9002, 502, 702, 'Taller 3', '2027-01-19T23:59');
assignment(802, 502, 702, 'Taller 3', '2027-01-19T23:59', 'new');
event(9003, 501, 703, 'Informe 1', '2027-01-20T23:59');
assignment(803, 501, 703, 'Informe 1', '2027-01-20T23:59', 'new');
event(9004, 502, 704, 'Práctica 2', '2027-01-18T23:59');
assignment(804, 502, 704, 'Práctica 2', '2027-01-18T23:59', 'new', { cutoff: '2027-01-20T23:59' });

// Gradebook of course 502: 16 of 25 graded out of 100 (the mock's numbers).
const gradeItem = (id, courseId, type, name, max, raw = null, cmid = null) => {
  db.prepare(
    `INSERT INTO pva_grade_item (item_id, user_id, course_id, itemtype, iteminstance, cmid, itemname, grademin, grademax, sort_index, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
  ).run(id, USER, courseId, type, id, cmid, name, max, id, T, T);
  db.prepare(
    `INSERT INTO pva_grade_value (item_id, graderaw, graderaw_src, gradedategraded, grade_display, percentage_display, range_display, feedback_html, fetched_at)
     VALUES (?, ?, ?, ?, '-', '-', '-', ?, ?)`
  ).run(id, raw, raw === null ? null : String(raw), raw === null ? null : s('2027-01-18T10:00'), raw === null ? '' : '<p>Repasa la tercera forma normal.</p>', T);
};
gradeItem(1, 502, 'course', null, 100);
gradeItem(2, 502, 'mod', 'Quiz 1', 15, 10);
gradeItem(3, 502, 'mod', 'Taller 1', 5, 3.5);
gradeItem(4, 502, 'mod', 'Taller 2', 5, 2.5);
gradeItem(5, 502, 'mod', 'Taller 3', 5, null, 702);
gradeItem(6, 502, 'mod', 'Parcial', 70);
// Course 501 does not add up: it must say so, not guess.
gradeItem(10, 501, 'course', null, 100);
gradeItem(11, 501, 'mod', 'Ensayo 1', 15, 14);
gradeItem(12, 501, 'mod', 'Ensayo 2', 15);
db.prepare("INSERT INTO pva_grade_change (item_id, kind, new_raw_src, detected_at) VALUES (2, 'published', '10', ?)").run(s('2027-01-19T09:12'));
db.prepare(
  "INSERT INTO pva_alert (user_id, kind, source, subject_key, course_id, title, occurred_at, created_at) VALUES (?, 'anuncio', 'diff', 'discussion:1', 501, 'Cambio de aula', ?, ?)"
).run(USER, s('2027-01-18T18:40'), s('2027-01-18T18:40'));
db.prepare("INSERT INTO holds (user_id, code, title, severity) VALUES (?, 'H1', 'Documento pendiente', 'unknown')").run(USER);
for (const kind of ['mySchedule', 'holds', 'pvaGrades', 'pvaCalendar', 'pvaSubmissions']) {
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, ?, 'ok', ?, ?)").run(
    USER,
    kind,
    '2027-01-19 17:40:00',
    '2027-01-19 17:48:00'
  );
}

// ── The app, wired as src/server.js wires it ──────────────────────────────
const serverSource = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const guardAt = serverSource.indexOf("app.use('/api', auth.localRequestGuard, auth.authMiddleware);");
const mountAt = serverSource.indexOf("app.use('/api/panel', createPanelRouter());");
assert.ok(guardAt > 0 && mountAt > guardAt, 'el panel se monta en server.js detrás del guard local y la sesión');

const app = express();
app.use(express.json());
app.use('/api', auth.localRequestGuard, auth.authMiddleware);
app.use('/api/panel', createPanelRouter({ clock: () => now }));
const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const base = `http://127.0.0.1:${server.address().port}`;
const session = auth.createSession(USER);
const cookie = `${auth.SESSION_COOKIE}=${session.token}`;

async function call(method, route, { body, headers = {}, signedIn = true } = {}) {
  const response = await fetch(`${base}/api/panel${route}`, {
    method,
    headers: {
      ...(signedIn ? { cookie } : {}),
      ...(method === 'GET' ? {} : { origin: base, [auth.CSRF_HEADER]: session.csrfToken, 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const pvaState = () =>
  JSON.stringify([
    db.prepare('SELECT alert_id, delivered_at, kino_at FROM pva_alert ORDER BY alert_id').all(),
    db.prepare('SELECT change_id, notified_at FROM pva_grade_change ORDER BY change_id').all(),
    db.prepare('SELECT COUNT(*) AS n FROM pva_write').get(),
  ]);

try {
  // ── The same guard and session as the other /api routes ──────────────────
  assert.equal((await call('GET', '/hoy', { signedIn: false })).status, 401, 'sin sesión no se lee nada');
  // fetch never sends a custom Host, so this one goes through node:http.
  const foreignHost = await new Promise((resolve, reject) => {
    const request = http.request(
      `${base}/api/panel/notas`,
      { headers: { host: 'evil.example', cookie } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      }
    );
    request.on('error', reject);
    request.end();
  });
  assert.equal(foreignHost, 421, 'otro host no entra');
  assert.equal(
    (await call('PUT', '/tarjetas', { body: { visible: { dinero: false } }, headers: { origin: 'https://evil.example' } })).status,
    403,
    'un Origin ajeno no cambia tarjetas'
  );
  assert.equal(
    (await call('POST', '/cambios/grade:1/visto', { headers: { origin: 'https://evil.example' } })).status,
    403,
    'un Origin ajeno no marca cambios'
  );
  assert.equal(
    (await call('PUT', '/tarjetas', { body: { visible: { dinero: false } }, headers: { [auth.CSRF_HEADER]: 'otro' } })).status,
    403,
    'sin el token CSRF no se escribe'
  );

  // ── Hoy ─────────────────────────────────────────────────────────────────
  const hoy = (await call('GET', '/hoy')).body;
  assert.equal(hoy.today, '2027-01-19');
  assert.equal(hoy.term, '3010');
  assert.equal(hoy.next.kind, 'class');
  assert.equal(hoy.next.title, 'Materia de prueba B');
  assert.equal(hoy.next.ongoing, true, 'la clase de las 1:00 está en curso a la 1:50');
  assert.equal(hoy.next.minutesLeft, 70);
  assert.equal(hoy.termAhead, null, 'con clases por delante no se habla del ciclo que viene');
  assert.deepEqual(
    hoy.agenda.map((entry) => `${entry.kind}:${entry.title}`),
    ['class:Materia de prueba A', 'delivered:Foro 1', 'class:Materia de prueba B', 'class:Materia de prueba C', 'due:Taller 3'],
    'la sección dada de baja no sale en el día'
  );
  assert.equal(hoy.agenda[1].submittedAt, '2027-01-19T08:52:00-04:00');
  assert.deepEqual(hoy.week.days[0].items.map((item) => `${item.kind}:${item.title}`), ['rescue:Práctica 2', 'due:Informe 1']);
  assert.equal(hoy.week.days[0].items[1].courseLabel, 'Materia de prueba A');
  const keys = (cards) => cards.map((card) => card.key);
  assert.deepEqual(keys(hoy.board.soon), ['tramites', 'notas'], 'lo que pide acción sin fecha va arriba');
  assert.deepEqual(keys(hoy.board.later), ['dinero', 'inscripcion']);
  const dinero = hoy.board.later[0];
  assert.equal(dinero.state, 'first_time', 'la cuenta nunca se leyó: no es "no debes nada"');
  assert.equal(dinero.summary.owed, null, 'y ningún monto inventado');
  const tramites = hoy.board.soon[0];
  assert.equal(tramites.state, 'ok');
  assert.equal(tramites.source.readAt, '2027-01-19 17:48:00', 'cada tarjeta dice cuándo se leyó');
  assert.equal(tramites.summary.holds[0].blocksEnrollment, null, '"unknown" no es "no frena"');
  assert.equal(tramites.summary.evaluations, null, 'la evaluación profesoral no está en los datos');
  assert.equal(hoy.board.later[1].state, 'first_time', 'la ventana de inscripción nunca se leyó');
  assert.equal(hoy.board.soon[1].summary.worst.name, 'Materia de prueba B');
  assert.equal(hoy.board.soon[1].summary.worst.standing.verdict, 'pide_subir');

  // ── Cambios: the first read seeds; a moved date and a new room show up ───
  const before = pvaState();
  const seeded = (await call('GET', '/cambios')).body;
  assert.deepEqual(seeded.items.map((item) => item.id), ['grade:1', 'alert:1'], 'la primera lectura no inventa cambios');
  assert.equal(seeded.items[0].screen, 'notas');
  assert.equal(seeded.items[0].isNew, true);
  assert.equal(seeded.items[0].courseLabel, 'Materia de prueba B');
  assert.equal(seeded.sinceYesterday, 2);

  now = at('2027-01-19T14:30');
  db.prepare('UPDATE pva_calendar_event SET timesort = ? WHERE event_id = 9003').run(s('2027-01-21T23:59'));
  db.prepare('UPDATE sections SET meetings = ? WHERE id = ?').run(
    JSON.stringify([{ days: ['Tu'], start: '13:00', end: '15:00', room: 'B-204' }]),
    sectionB
  );
  db.prepare("INSERT INTO holds (user_id, code, title, severity) VALUES (?, 'H2', 'Pago pendiente de verificación', 'blocking')").run(USER);
  const moved = (await call('GET', '/cambios')).body;
  const byKind = Object.fromEntries(moved.items.map((item) => [item.kind, item]));
  assert.equal(byKind.date_moved.title, 'Informe 1');
  assert.equal(byKind.date_moved.screen, 'hoy');
  assert.equal(byKind.date_moved.before, String(s('2027-01-20T23:59')));
  assert.equal(byKind.schedule_changed.platform, 'micampus');
  assert.match(byKind.schedule_changed.after, /B-204/);
  assert.equal(byKind.hold_added.screen, 'tramites');
  assert.equal(moved.items[0].detectedAt, '2027-01-19T14:30:00-04:00', 'la hora es cuando mikampus lo notó');
  // Reading again finds nothing new.
  assert.equal((await call('GET', '/cambios')).body.items.length, moved.items.length);
  const informe = (await call('GET', '/hoy')).body.week.days[1].items.find((item) => item.title === 'Informe 1');
  assert.equal(informe.dateChanged, true, 'la fecha nueva se marca en Esta semana');

  // Two holds with one title share a key; that is not a difference on every read.
  db.prepare("INSERT INTO holds (user_id, code, title, severity) VALUES (?, NULL, 'Biblioteca', 'unknown'), (?, NULL, 'Biblioteca', 'unknown')").run(USER, USER);
  await call('GET', '/cambios');
  const written = db.prepare('SELECT total_changes() AS n');
  const quiet = written.get().n;
  await call('GET', '/cambios');
  assert.equal(written.get().n, quiet, 'leer lo mismo no escribe nada');
  db.prepare("DELETE FROM holds WHERE title = 'Biblioteca'").run();

  // Opened: no longer new, stored in mikampus only.
  const seen = await call('POST', '/cambios/grade:1/visto');
  assert.equal(seen.status, 200);
  assert.equal(seen.body.seenAt, '2027-01-19T14:30:00-04:00');
  assert.equal((await call('POST', '/cambios/grade:1/visto')).status, 200, 'abrirlo dos veces no falla');
  assert.equal((await call('GET', '/cambios')).body.items.find((item) => item.id === 'grade:1').isNew, false);
  assert.equal(pvaState(), before, 'abrir un cambio nunca marca nada como leído en la PVA');
  assert.equal((await call('POST', '/cambios/grade:99/visto')).status, 404);
  assert.equal((await call('POST', '/cambios/nada/visto')).status, 400);

  // ── Notas ───────────────────────────────────────────────────────────────
  const notas = (await call('GET', '/notas')).body;
  const bd = notas.courses.find((entry) => entry.courseId === 502);
  assert.equal(bd.standing.verdict, 'pide_subir');
  assert.equal(bd.standing.earned, 16);
  assert.equal(bd.standing.needed, 54);
  const odd = notas.courses.find((entry) => entry.courseId === 501);
  assert.equal(odd.standing.verdict, 'no_se_sabe');
  assert.equal(odd.standing.reason, 'pesos_no_cuadran');
  assert.equal(odd.standing.needed, null, 'cuando los pesos no cuadran no hay número');
  const detail = (await call('GET', '/notas/502')).body;
  assert.deepEqual(detail.graded.map((item) => item.name), ['Quiz 1', 'Taller 1', 'Taller 2']);
  assert.equal(detail.graded[0].isNew, false, 'ya se abrió en Cambios');
  assert.equal(detail.graded[0].feedback, 'Repasa la tercera forma normal.');
  assert.deepEqual(detail.pending.map((item) => [item.name, item.dueAt]), [
    ['Taller 3', '2027-01-19T23:59:00-04:00'],
    ['Parcial', null],
  ]);
  assert.equal((await call('GET', '/notas/999')).status, 404);

  // The list says which course has a grade nobody opened yet, and in what term we are.
  assert.equal(bd.hasNewGrade, false, 'la nota nueva de Bases de datos ya se abrió en Cambios');
  assert.equal(odd.hasNewGrade, false);
  assert.deepEqual(notas.term, { label: '2027-1', startDate: '2027-01-11' });
  const oddItem = db.prepare("SELECT item_id AS id FROM pva_grade_item WHERE course_id = 501 AND itemtype = 'mod' LIMIT 1").get().id;
  db.prepare("INSERT INTO pva_grade_change (item_id, kind, new_raw_src, detected_at) VALUES (?, 'published', '5', ?)").run(oddItem, s('2027-01-19T12:00'));
  assert.equal(odd.ended, false, 'sin fecha de fin sigue corriendo');
  db.prepare('UPDATE pva_course SET enddate = ? WHERE course_id = 501').run(s('2027-01-01T00:00'));
  const ended = (await call('GET', '/notas')).body;
  assert.equal(ended.courses.find((entry) => entry.courseId === 501).ended, true, 'terminó hace más de dos semanas');
  db.prepare('UPDATE pva_course SET enddate = NULL WHERE course_id = 501').run();
  const fresh = (await call('GET', '/notas')).body;
  assert.equal(fresh.courses.find((entry) => entry.courseId === 501).hasNewGrade, true);
  assert.equal(fresh.courses.find((entry) => entry.courseId === 502).hasNewGrade, false, 'solo la materia que la tiene');
  db.prepare('DELETE FROM pva_grade_change WHERE item_id = ?').run(oddItem);

  // The report link comes from the site address the PVA client stored, without
  // a login or token; with no address, or one that is not http(s), there is none.
  assert.equal((await call('GET', '/notas/502')).body.reportUrl, null, 'sin dirección guardada no hay enlace');
  const need = db.prepare('PRAGMA table_info(pva_identity)').all().filter((col) => col.notnull && col.dflt_value === null && !col.pk);
  const identity = (siteurl) => {
    db.prepare('DELETE FROM pva_identity').run();
    const row = Object.fromEntries(need.map((col) => [col.name, /INT/i.test(col.type) ? 1 : 'x']));
    const cols = ['user_id', ...Object.keys(row)];
    db.prepare(`INSERT INTO pva_identity (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(USER, ...Object.values({ ...row, siteurl }));
  };
  identity('https://usuario:clave@pva.example.test/moodle?wstoken=secreto');
  assert.equal((await call('GET', '/notas/502')).body.reportUrl, 'https://pva.example.test/moodle/grade/report/user/index.php?id=502');
  identity('javascript:alert(1)');
  assert.equal((await call('GET', '/notas/502')).body.reportUrl, null);
  db.prepare('DELETE FROM pva_identity').run();

  // ── Which cards are visible ────────────────────────────────────────────
  assert.deepEqual((await call('GET', '/tarjetas')).body.cards.map((card) => card.visible), [true, true, true, true]);
  const hid = await call('PUT', '/tarjetas', { body: { visible: { tramites: false, dinero: false } } });
  assert.equal(hid.status, 200);
  assert.deepEqual(hid.body.cards.filter((card) => !card.visible).map((card) => card.key), ['dinero', 'tramites']);
  const board = (await call('GET', '/hoy')).body.board;
  assert.ok(![...board.soon, ...board.later].some((card) => card.key === 'tramites'), 'oculta no sale en Hoy');
  assert.deepEqual(board.hidden, ['dinero', 'tramites']);
  assert.equal((await call('PUT', '/tarjetas', { body: { visible: { orden: 1 } } })).status, 400, 'el orden no se guarda');
  assert.equal((await call('PUT', '/tarjetas', { body: { visible: { otra: true } } })).status, 400);
  assert.equal((await call('PUT', '/tarjetas', { body: { visible: { tramites: true } } })).body.cards[2].visible, true);

  // ── An empty term answers, it does not fail ────────────────────────────
  db.exec('DELETE FROM enrollments; DELETE FROM pva_calendar_event;');
  const empty = (await call('GET', '/hoy')).body;
  assert.equal(empty.next, null);
  assert.deepEqual(empty.agenda, []);
  assert.equal(empty.termAhead, null, 'sin ciclo siguiente no se inventa una fecha');
  db.prepare("INSERT INTO terms (code, label, start_date, end_date) VALUES ('3020', 'Mayo de 2027', '2027-05-10', '2027-08-10')").run();
  assert.deepEqual((await call('GET', '/hoy')).body.termAhead, { label: 'Mayo de 2027', startsOn: '2027-05-10' });
} finally {
  server.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ panel API: guard y sesión, Hoy, Cambios entre dos lecturas, Notas y tarjetas');

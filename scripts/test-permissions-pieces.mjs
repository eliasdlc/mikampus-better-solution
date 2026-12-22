// An area covers every piece of an answer, not only the main data of its tool.
//
// An invented database carries a distinct marker per area. Every reading tool
// is called through the real MCP server with each area alone and with each area
// revoked, and no marker of an area the connection does not hold may appear
// anywhere in the output. What was left out is said in one `sin_permiso` entry.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-pieces-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.MIKAMPUS_AGENT_TOKEN = 'agente-'.repeat(6);
process.env.MIKAMPUS_SILENT = '1';
fs.mkdirSync(process.env.MIKAMPUS_RUNTIME_DIR, { recursive: true });

const { db } = await import('../src/db.js');
const { AREA_KEYS, areaOf, expiryFor } = await import('../src/shared/permissions.ts');
const { createMcpServer, registerActions, registerWrites } = await import('../src/mcp/server.js');
const { READ_TOOLS } = await import('../src/mcp/tools.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

const NOW = new Date('2026-10-06T10:00:00');
const S = Math.floor(NOW.getTime() / 1000);
const DAY = 86_400;
const iso = (offsetSeconds) => new Date((S + offsetSeconds) * 1000).toISOString();
const insert = (table, row) => {
  const keys = Object.keys(row);
  return db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid;
};

// ── The invented student ────────────────────────────────────────────────────
db.exec('PRAGMA synchronous = OFF'); // invented data, hundreds of small inserts
db.exec("INSERT OR IGNORE INTO users (id, portal_username) VALUES (1, 'estudiante.prueba')");
insert('profile', { user_id: 1, career: 'ICC', pensum_no: '2020', cohort_start_term: 'Septiembre de 2024' });
insert('terms', { code: '1940', label: 'Septiembre de 2026', start_date: '2026-09-01', end_date: '2026-12-07' });
insert('terms', { code: '1950', label: 'Enero de 2027', start_date: '2027-01-08', end_date: '2027-04-20' });

const meetings = (room) => JSON.stringify([{ days: ['Tu', 'Th'], start: '18:00', end: '20:00', room }]);
const course = (code, title) => insert('courses', { code, subject: code.split('-')[0], catalog_nbr: code.split('-')[1], title, credits: 4 });
const section = (courseId, classNbr, extra) => insert('sections', { course_id: courseId, term: '1940', class_nbr: classNbr, section: '101', component: 'LEC', ...extra });

// schedule: one enrolled course. Its section is only in the catalog because
// the student is in it (the term was never swept).
const enrolledCourse = course('QHO-101', 'QHO Redes');
const enrolledSection = section(enrolledCourse, '5001', { instructor: 'Docente Prueba 7', meetings: meetings('QHO-A1') });
insert('enrollments', { user_id: 1, term: '1940', course_id: enrolledCourse, section_id: enrolledSection, status: 'enrolled', units: 4, start_date: '2026-09-01', end_date: '2026-12-07' });
insert('sync_log', { user_id: 1, kind: 'mySchedule', status: 'ok', detail: 'QHO filas', finished_at: iso(-3 * DAY) });

// curriculum_enrollment: plan, cart, enrollment window, seat watcher.
const pendingCourse = course('QPEN-201', 'QPEN Compiladores');
section(pendingCourse, '6001', { instructor: 'Docente Prueba 8', meetings: meetings('B2') });
insert('pensum', { user_id: 1, code: 'QPEN-201', subject: 'QPEN', catalog_nbr: '201', units: 4, status: 'pending' });
const plan = insert('pensum_plans', { plan_key: 'ICC|2020', career: 'ICC', pensum_no: '2020' });
const rootGroup = insert('requirement_groups', { plan_id: plan, kind: 'raiz', label: 'QPEN plan', position: 0 });
const period = insert('requirement_groups', { plan_id: plan, parent_id: rootGroup, kind: 'periodo', label: 'QPEN período', year: 1, period: 1, position: 1 });
insert('requirement_courses', { group_id: period, code: 'QPEN-201', subject: 'QPEN', catalog_nbr: '201', title: 'QPEN Compiladores', units: 4 });
insert('requirement_progress', { user_id: 1, plan_id: plan, position: 0, satisfied: 0, units_taken: 60, units_needed: 137 });
insert('requirement_progress', { user_id: 1, plan_id: plan, position: 1, satisfied: 0, units_taken: 0, units_needed: 4 });
insert('cart_rows', { user_id: 1, idx: 0, class_label: 'QPEN-301-101', course_code: 'QPEN-301', title: 'QPEN Sistemas', section: '101', class_nbr: '6100', status: 'closed' });
insert('enrollment_windows', { term_code: '1940', session: 'QPEN sesión', starts_at: '2026-10-01', ends_at: '2026-10-08', precision: 'date', user_id: 1 });
insert('watchers', { user_id: 1, interval_ms: 60_000, appointment_at: iso(2 * DAY), status: 'monitoring-gap', pause_reason: 'QPEN hueco' });
insert('sync_log', { user_id: 1, kind: 'advisement', status: 'ok', detail: 'QPEN filas', finished_at: iso(-40 * DAY) });

// payments: only the text of a hold, and the sync of the account.
insert('holds', { user_id: 1, code: 'QPAG', title: 'QPAG deuda de 12,345.67', description: 'QPAG pasa por caja', severity: 'blocking' });
insert('sync_log', { user_id: 1, kind: 'account', status: 'ok', detail: 'QPAG balance', finished_at: iso(-3600) });

// tasks_grades: transcript (its index is 3.429) and the PVA.
insert('grades', { user_id: 1, term: 'Enero de 2026', course_code: 'QTAR-101', subject: 'QTAR', title: 'QTAR Cálculo', grade: 'A', credits: 3, status: 'taken' });
insert('grades', { user_id: 1, term: 'Mayo de 2026', course_code: 'QTAR-102', subject: 'QTAR', title: 'QTAR Física', grade: 'B', credits: 4, status: 'taken' });
insert('goals', { user_id: 1, kind: 'gpa', target: 3.7 });
insert('sync_log', { user_id: 1, kind: 'grades', status: 'ok', detail: 'QTAR filas', finished_at: iso(-20 * DAY) });
const seen = { first_seen_at: S, last_seen_at: S };
insert('pva_course', { course_id: 800, user_id: 1, shortname: 'CSTI-1940-5001', fullname: 'CSTI-1940-5001 - QTAR Aula', ...seen });
insert('pva_assignment', { assignment_id: 900, user_id: 1, cmid: 910, course_id: 800, name: 'QTAR informe', duedate: S + 3 * DAY, ...Object.fromEntries(db.prepare('PRAGMA table_info(pva_assignment)').all().filter((column) => column.notnull && column.dflt_value === null && !['assignment_id', 'user_id', 'cmid', 'course_id', 'name'].includes(column.name)).map((column) => [column.name, column.type === 'TEXT' ? '' : S])) });
insert('pva_forum', { forum_id: 700, user_id: 1, course_id: 800, cmid: 710, type: 'general', name: 'QTAR foro', duedate: S + 4 * DAY, fetched_at: S });

// What mikampus did: one row per write area, one kind nobody knows.
insert('action_log', { user_id: 1, action: 'mcp:pva_forum_reply', detail: 'QPVA foro', portal_response: 'QPVA publicado', ok: 1 });
insert('action_log', { user_id: 1, action: 'mcp:pva_forum_reply:verificación', detail: 'QPVA foro', portal_response: 'QPVA releído', ok: 1 });
insert('action_log', { user_id: 1, action: 'enroll', detail: 'QMIC inscripción', portal_response: 'QMIC Success', ok: 1 });
insert('action_log', { user_id: 1, action: 'mcp:micampus_drop', detail: 'QMIC baja', portal_response: 'QMIC baja', ok: 1 });
insert('action_log', { user_id: 1, action: 'mcp:pva_alerts', detail: 'QCAL avisos', portal_response: 'QCAL', ok: 1 });
insert('action_log', { user_id: 1, action: '__proto__', detail: 'QRARO', portal_response: 'QRARO', ok: 1 });
insert('sync_log', { user_id: 1, kind: 'constructor', status: 'ok', detail: 'QRARO', finished_at: iso(-60) });

// Two tickets of the action lane, one per write area. The import creates the table.
await import('../src/mcp/tickets.js');
const ticket = (id, kind, summary) => {
  const columns = db.prepare('PRAGMA table_info(mcp_action_tickets)').all();
  const known = { id, kind, summary, state: 'pending', created_at: iso(0), expires_at: new Date(Date.now() + 600_000).toISOString() };
  const row = {};
  for (const column of columns) {
    if (Object.hasOwn(known, column.name)) row[column.name] = known[column.name];
    else if (column.notnull && column.dflt_value === null) row[column.name] = column.type === 'TEXT' ? '[]' : 0;
  }
  insert('mcp_action_tickets', row);
};
ticket('t-pva', 'pva_forum_reply', 'QPVA ticket');
ticket('t-mic', 'drop_class', 'QMIC ticket');

// ── The markers ─────────────────────────────────────────────────────────────
const named = (keys) => `"(?:kind|key|what)":"(?:${keys})"|(?:${keys}) (?:está viejo|nunca se leyó)`;
const MARKERS = {
  schedule: new RegExp(`QHO|Docente Prueba 7|hasSchedule|nothing_enrolled|${named('mySchedule|terms|academicCalendar')}`),
  tasks_grades: new RegExp(`QTAR|3\\.42\\d|${named('grades|pva[A-Z]\\w*')}`),
  curriculum_enrollment: new RegExp(`QPEN|\\b137\\b|enrollment_window|watcher|${named('advisement|holds|cart|enrollmentWindows|catalog')}`),
  payments: new RegExp(`QPAG|12,345|${named('account')}`),
  pva_write: /QPVA/,
  micampus_write: /QMIC/,
  calendar_reminders: /QCAL/,
};

// Every reading tool with arguments that make it answer with data.
const CALLS = {
  get_overview: [{}],
  get_cycle: [{}, { term: '1950' }],
  get_schedule: [{}],
  get_academics: [{ includeCourses: true }],
  get_degree_progress: [{ term: '1940' }, { status: 'all', term: '1940' }],
  find_courses: [{ term: '1940' }, { term: '1940', fitsSchedule: true }, { term: '1940', codes: ['QHO-101'] }],
  suggest_load: [{ term: '1940' }],
  get_blockers: [{}],
  get_upcoming: [{ horizonDays: 60 }],
  get_pva_courses: [{ term: '1940' }],
  get_pending: [{}],
  get_pva_news: [{}],
  get_pva_due: [{}],
  get_pva_assignment: [{ assignmentId: 900 }],
  get_pva_grades: [{ course: 'CSTI-1940-5001' }],
  get_pva_announcements: [{}],
  get_pva_forum: [{ forumId: 700 }],
  get_pva_section: [{ course: 'CSTI-1940-5001' }],
  search_pva_files: [{ query: 'integral' }],
  get_pva_file: [{ query: 'integral' }],
  get_activity: [{ limit: 100 }, { limit: 1 }],
  list_pending_actions: [{}],
  sync_now: [{ datasets: ['mySchedule'] }],
  get_pva_discussions: [{ forumId: 700 }],
};

// A stand-in for the agent: the lane answers what it would, dependencies and all.
const agent = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url.endsWith('/foro/discusiones')) return res.end(JSON.stringify({ forum: { name: 'QTAR foro' }, discussions: [] }));
  res.end(
    JSON.stringify({
      sources: [
        { key: 'mySchedule', label: 'Horario', status: 'updated', detail: 'QHO filas' },
        { key: 'grades', label: 'Notas', status: 'updated', detail: 'QTAR filas' },
        { key: 'advisement', label: 'Avance', status: 'updated', detail: 'QPEN filas' },
        { key: 'account', label: 'Cuenta', status: 'updated', detail: 'QPAG filas' },
        { key: '__proto__', label: 'Rara', status: 'updated', detail: 'QRARO' },
      ],
      catalog: [],
      joinedRunning: false,
    })
  );
});
await new Promise((resolve) => agent.listen(0, '127.0.0.1', resolve));
fs.writeFileSync(
  path.join(process.env.MIKAMPUS_RUNTIME_DIR, 'agent.lock.json'),
  JSON.stringify({ pid: process.pid, port: agent.address().port, startedAt: iso(-DAY) })
);

function grantOnly(areas) {
  db.exec('DELETE FROM agent_grant');
  for (const area of areas) {
    const at = Date.now() - 1000;
    insert('agent_grant', { user_id: 1, connection: 'laptop', area, granted_at: at, expires_at: expiryFor(area, at) });
  }
}

const server = createMcpServer({ connection: 'laptop', allowActions: true, allowWrites: true, now: () => NOW });
await registerWrites(server);
await registerActions(server);
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: 'test-pieces', version: '1.0.0' });
await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

const run = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { ...result, all: JSON.stringify(result) };
};
const denied = (result) => (result.structuredContent?.unknown ?? []).filter((entry) => entry.kind === 'sin_permiso');

try {
  for (const tool of READ_TOOLS) assert.ok(CALLS[tool.name], `${tool.name} has no call here: add it to CALLS with arguments that return data`);

  // With everything granted each marker shows, so its absence below means something.
  grantOnly(AREA_KEYS);
  let everything = '';
  for (const [name, calls] of Object.entries(CALLS)) {
    for (const args of calls) {
      const result = await run(name, args);
      assert.equal(result.isError, undefined, `${name}: ${result.content?.[0]?.text}`);
      assert.deepEqual(denied(result), [], `${name} leaves nothing out when everything is granted`);
      everything += result.all;
    }
  }
  for (const [area, marker] of Object.entries(MARKERS)) assert.ok(marker.test(everything), `${area} has a marker in some answer`);
  assert.ok(!/QRARO/.test(everything),'a kind mikampus does not know has no area, so nobody reads it');

  // Each area alone, and each area revoked.
  const scenarios = AREA_KEYS.flatMap((area) => [
    { label: `only ${area}`, granted: [area] },
    { label: `without ${area}`, granted: AREA_KEYS.filter((key) => key !== area) },
  ]);
  const leaks = [];
  for (const { label, granted } of scenarios) {
    grantOnly(granted);
    for (const [name, calls] of Object.entries(CALLS)) {
      for (const args of calls) {
        const result = await run(name, args);
        if (result.isError) {
          assert.match(result.content[0].text, /no tiene permiso/, `${label}, ${name} fails only for the permission: ${result.content[0].text}`);
        }
        assert.ok(denied(result).length <= 1, `${label}, ${name}: one entry says what was left out`);
        for (const [area, marker] of Object.entries(MARKERS)) {
          const hit = granted.includes(area) ? null : marker.exec(result.all);
          if (hit) leaks.push(`${label}: ${name} ${JSON.stringify(args)} shows ${area} (${result.all.slice(Math.max(0, hit.index - 40), hit.index + 50)})`);
        }
      }
    }
  }
  assert.deepEqual(leaks, [], `pieces of a revoked area in an answer:\n${leaks.join('\n')}`);

  // What was left out is said, never answered as "nothing".
  grantOnly(['curriculum_enrollment']);
  const overview = await run('get_overview');
  const data = overview.structuredContent.data;
  for (const key of ['gpa', 'enrolled', 'enrolledCredits']) assert.ok(!Object.hasOwn(data, key), `${key} is left out, not empty`);
  assert.equal(data.holds.total, 1, 'that a hold exists stays with curriculum_enrollment');
  assert.match(denied(overview)[0].reason, /Notas.*este agente no tiene permiso/);
  assert.match(denied(overview)[0].reason, /Horario/);
  assert.doesNotMatch(overview.content[0].text, /0 materia|Sin índice/);
  const blockers = await run('get_blockers');
  const hold = blockers.structuredContent.data.blockers.find((entry) => entry.kind === 'hold');
  assert.equal(hold.severity, 'alta', 'the hold is still there');
  assert.match(hold.detail, /no tiene permiso/);
  const activity = await run('get_activity');
  assert.ok(!activity.structuredContent.unknown.some((entry) => entry.kind === 'acciones'), 'it does not say that nothing was ever done');
  assert.match(denied(activity)[0].reason, /Escribir en la PVA/);
  const search = await run('find_courses', { term: '1940', fitsSchedule: true });
  assert.ok(search.structuredContent.data.courses.length > 0, 'the search still answers');
  assert.match(denied(search)[0].reason, /Horario/, 'and says the clash was not checked');

  grantOnly(['schedule']);
  const upcoming = await run('get_upcoming', { horizonDays: 60 });
  assert.ok(upcoming.structuredContent.data.items.some((item) => item.kind === 'class'));
  assert.match(denied(upcoming)[0].reason, /tareas/);

  // One row a connection may read is found behind many it may not.
  grantOnly(['curriculum_enrollment', 'micampus_write']);
  for (let index = 0; index < 60; index += 1) insert('action_log', { user_id: 1, action: 'mcp:pva_forum_reply', detail: 'QPVA', ok: 1 });
  assert.match((await run('get_activity', { limit: 10 })).all, /QMIC/);

  console.log(`✓ permisos por pieza: ${scenarios.length} combinaciones de áreas sobre ${Object.keys(CALLS).length} herramientas de lectura, ninguna pieza de un área sin permiso (${AREA_KEYS.map((key) => areaOf(key).label).length} áreas)`);
} finally {
  await client.close();
  await server.close();
  await new Promise((resolve) => agent.close(resolve));
  db.close();
  await rm(dir, { recursive: true, force: true });
}

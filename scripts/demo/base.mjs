// The invented student of the Panel mocks, on Tuesday, January 19, 2027 at
// 1:50 p. m.: five courses, one term, their classes, deadlines and grades.
// Nothing here is a real person, course code or record.
//
// A screen that needs more data adds its own file next to this one instead of
// editing it (see scripts/panel-shots.mjs).
export const NOW = '2027-01-19T13:50';

const at = (local) => Date.parse(`${local}:00-04:00`);
export const seconds = (local) => Math.floor(at(local) / 1000);

const COURSES = [
  { id: 501, code: 'TST-201', title: 'Bases de datos II', nbr: '1001', meetings: [{ days: ['Tu'], start: '18:30', end: '20:30', room: 'B-204' }] },
  { id: 502, code: 'TST-202', title: 'Ética profesional', nbr: '1002', meetings: [{ days: ['Tu', 'Th'], start: '16:00', end: '18:00', room: 'A-102' }] },
  { id: 503, code: 'TST-203', title: 'Métodos numéricos', nbr: '1003', meetings: [{ days: ['Tu', 'Fr'], start: '08:00', end: '10:00', room: 'A-310' }] },
  { id: 504, code: 'TST-204', title: 'Redes I', nbr: '1004', meetings: [{ days: ['Tu'], start: '10:00', end: '12:00', room: 'B-110' }] },
  { id: 505, code: 'TST-205', title: 'Ingeniería de software I', nbr: '1005', meetings: [{ days: ['Mo', 'We'], start: '14:00', end: '16:00', room: 'A-204' }] },
];

const TASKS = [
  { id: 801, course: 504, name: 'Foro 1', due: '2027-01-19T09:00', status: 'submitted', modified: '2027-01-19T08:52' },
  { id: 802, course: 501, name: 'Taller 3', due: '2027-01-19T23:59', status: 'new' },
  { id: 803, course: 503, name: 'Práctica 2', due: '2027-01-18T23:59', status: 'new', cutoff: '2027-01-20T23:59' },
  { id: 804, course: 504, name: 'Informe de laboratorio 1', due: '2027-01-21T23:59', status: 'new' },
  { id: 805, course: 502, name: 'Foro 2', due: '2027-01-24T23:59', status: 'new' },
  { id: 806, course: 505, name: 'Avance 1', due: '2027-01-25T23:59', status: 'new' },
];

// [name, maximum, grade, graded on, feedback]. Every course adds up to 100.
const GRADES = {
  501: [
    ['Quiz 1', 15, 10, '2027-01-18T10:00', 'Repasa la tercera forma normal; la pregunta 4 iba por ahí.'],
    ['Taller 2', 5, 2.5, '2027-01-14T10:00'],
    ['Taller 1', 5, 3.5, '2027-01-12T10:00'],
    ['Taller 3', 5],
    ['Taller 4', 5],
    ['Parcial', 25],
    ['Proyecto final', 20],
    ['Examen final', 20],
  ],
  502: [['Ensayo 1', 15, 14, '2027-01-14T10:00'], ['Foro 1', 5, 0, '2027-01-13T10:00'], ['Parcial', 40], ['Trabajo final', 40]],
  503: [['Práctica 1', 15, 11, '2027-01-15T10:00'], ['Práctica 2', 15], ['Parcial', 35], ['Examen final', 35]],
  504: [['Laboratorio 0', 15, 12, '2027-01-15T10:00'], ['Informe de laboratorio 1', 15], ['Parcial', 35], ['Examen final', 35]],
  505: [['Propuesta', 10, 9, '2027-01-15T10:00'], ['Avance 1', 20], ['Avance 2', 30], ['Entrega final', 40]],
};

export function seed({ db, user }) {
  const read = seconds('2027-01-10T00:00');
  db.prepare("INSERT INTO terms (code, label, start_date, end_date) VALUES ('3010', '2027-1', '2027-01-11', '2027-05-01')").run();

  for (const { id, code, title, nbr, meetings } of COURSES) {
    const course = db
      .prepare("INSERT INTO courses (code, subject, catalog_nbr, title) VALUES (?, 'TST', ?, ?)")
      .run(code, code.slice(4), title).lastInsertRowid;
    const section = db
      .prepare("INSERT INTO sections (course_id, term, class_nbr, section, component, meetings) VALUES (?, '3010', ?, '01', 'TEO', ?)")
      .run(course, nbr, JSON.stringify(meetings)).lastInsertRowid;
    db.prepare("INSERT INTO enrollments (user_id, term, course_id, section_id, status) VALUES (?, '3010', ?, ?, 'enrolled')").run(user, course, section);
    db.prepare('INSERT INTO pva_course (course_id, user_id, shortname, fullname, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, user, code, title, read, read
    );
  }

  for (const { id, course, name, due, status, modified, cutoff } of TASKS) {
    const [event, cmid] = [id + 8200, id - 100];
    db.prepare(
      `INSERT INTO pva_calendar_event (event_id, user_id, course_id, cmid, modulename, eventtype, normalised_eventtype, name,
         activityname, timestart, timesort, timeusermidnight, timemodified, payload_hash, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, 'assign', 'due', 'course', ?, ?, ?, ?, ?, ?, 'h', ?, ?)`
    ).run(event, user, course, cmid, name, name, seconds(due), seconds(due), seconds(`${due.slice(0, 10)}T00:00`), read, read, read);
    db.prepare(
      `INSERT INTO pva_assignment (assignment_id, user_id, cmid, course_id, name, duedate, cutoffdate, remote_timemodified, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, user, cmid, course, name, seconds(due), cutoff ? seconds(cutoff) : null, read, read);
    db.prepare(
      `INSERT INTO pva_submission (assignment_id, attemptnumber, user_id, status, grading_status, timemodified, fetched_at)
       VALUES (?, 0, ?, ?, 'notgraded', ?, ?)`
    ).run(id, user, status, modified ? seconds(modified) : null, read);
  }

  let item = 0;
  const grade = (course, type, name, max, raw = null, on = null, feedback = '') => {
    item += 1;
    db.prepare(
      `INSERT INTO pva_grade_item (item_id, user_id, course_id, itemtype, iteminstance, cmid, itemname, grademin, grademax, sort_index, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, ?, ?)`
    ).run(item, user, course, type, item, name, max, item, read, read);
    db.prepare(
      `INSERT INTO pva_grade_value (item_id, graderaw, graderaw_src, gradedategraded, grade_display, percentage_display, range_display, feedback_html, fetched_at)
       VALUES (?, ?, ?, ?, '-', '-', '-', ?, ?)`
    ).run(item, raw, raw === null ? null : String(raw), on ? seconds(on) : null, feedback && `<p>${feedback}</p>`, read);
    return item;
  };
  for (const [course, items] of Object.entries(GRADES)) {
    grade(Number(course), 'course', null, 100);
    for (const row of items) grade(Number(course), 'mod', ...row);
  }
  const quiz = db.prepare("SELECT item_id AS id FROM pva_grade_item WHERE itemname = 'Quiz 1'").get().id;
  db.prepare("INSERT INTO pva_grade_change (item_id, kind, new_raw_src, detected_at) VALUES (?, 'published', '10', ?)").run(quiz, seconds('2027-01-19T09:12'));
  db.prepare(
    `INSERT INTO pva_alert (user_id, kind, source, subject_key, course_id, title, occurred_at, created_at)
     VALUES (?, 'anuncio', 'diff', 'discussion:1', 502, 'La clase del jueves es en el A-204', ?, ?)`
  ).run(user, seconds('2027-01-19T07:55'), seconds('2027-01-19T07:55'));
  db.prepare(
    `INSERT INTO panel_change (user_id, kind, platform, subject_key, label, course_id, before_value, after_value, detected_at)
     VALUES (?, 'date_moved', 'pva', 'deadline:9004', 'Informe de laboratorio 1', 504, ?, ?, ?)`
  ).run(user, String(seconds('2027-01-20T23:59')), String(seconds('2027-01-21T23:59')), at('2027-01-18T18:40'));

  for (const kind of ['mySchedule', 'grades', 'holds', 'pvaGrades', 'pvaCalendar', 'pvaSubmissions']) {
    db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, ?, 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(user, kind);
  }
}

const readAt = '2027-01-19T17:48:00.000Z';
const source = {
  key: 'mySchedule', label: 'Horario', dependsOn: [], ttlMs: 3600000, naturalTtlMs: 0, needsPortal: true,
  syncedAt: readAt, ageMs: 120000, expired: false, relevant: true, lastRunAt: readAt, lastSuccessAt: readAt,
  lastStatus: 'updated', error: null, retryAt: null, cooling: false,
};

export const api = {
  '/api/sync': {
    now: '2027-01-19T17:50:00.000Z', running: false, hold: null,
    interval: { ms: 3600000, defaultMs: 3600000, minMs: 900000, maxMs: 86400000 },
    sources: [source],
  },
};

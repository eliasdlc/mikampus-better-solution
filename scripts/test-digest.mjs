// Avisos, the pure rules (src/shared/panel/digest.ts): the words of the digest,
// when it goes out, and the three notices apart. Every class, task and date is
// invented. The clock is always a parameter.
import assert from 'node:assert/strict';
import { apartNotices, buildDigest, clockLabel, digestDecision } from '../src/shared/panel/digest.ts';

const at = (local) => Date.parse(`${local}:00-04:00`);
const HOUR = 3_600_000;
// Tuesday 19 January 2027 (the mock's day), 7:00 a. m.
const morning = at('2027-01-19T07:00');

const klass = (title, time, past = false) => ({
  kind: 'class',
  id: title,
  title,
  courseCode: null,
  component: null,
  room: null,
  at: `2027-01-19T${time}:00-04:00`,
  endsAt: `2027-01-19T${time}:00-04:00`,
  ongoing: false,
  past,
});
const due = (title, time) => ({
  kind: 'due',
  id: title,
  title,
  courseLabel: null,
  at: `2027-01-19T${time}:00-04:00`,
  submittedAt: null,
  submitted: false,
  past: false,
  url: null,
});

// ── The words of the mock ──────────────────────────────────────────────────
assert.equal(clockLabel(at('2027-01-19T16:00')), '4:00 p. m.');
assert.equal(clockLabel(at('2027-01-19T00:05')), '12:05 a. m.');
assert.equal(clockLabel(at('2027-01-19T12:30')), '12:30 p. m.');

const mock = buildDigest(
  {
    agenda: [klass('Redes I', '08:00'), klass('Ética', '16:00'), due('Taller 3', '23:59')],
    changes: [
      { kind: 'grade_new', title: 'Quiz 1', courseLabel: 'Ética', sinceYesterday: true },
      { kind: 'date_moved', title: 'Laboratorio 2', courseLabel: 'Redes I', sinceYesterday: true },
      { kind: 'announcement', title: 'Viejo', courseLabel: 'Ética', sinceYesterday: false },
    ],
    failing: [],
    feedOnly: 0,
  },
  morning
);
assert.equal(mock.title, 'Martes 19: 2 clases por delante y 1 entrega');
assert.deepEqual(mock.lines, [
  'Redes I a las 8:00 a. m. y Ética a las 4:00 p. m. Taller 3 vence hoy, 11:59 p. m.',
  'Desde ayer: nota nueva en Quiz 1 y una fecha movida en Redes I.',
]);
assert.equal(mock.day, '2027-01-19');
assert.equal(mock.quiet, false);

// A class already over does not count as "por delante".
const later = buildDigest({ agenda: [klass('Redes I', '08:00', true), klass('Ética', '16:00')], changes: [], failing: [], feedOnly: 0 }, at('2027-01-19T11:00'));
assert.equal(later.title, 'Martes 19: 1 clase por delante');

// Nothing today and nothing new: one line, the title alone.
const quiet = buildDigest({ agenda: [], changes: [], failing: [], feedOnly: 0 }, morning);
assert.equal(quiet.title, 'Martes 19: nada para hoy y nada nuevo desde ayer');
assert.deepEqual(quiet.lines, []);
assert.equal(quiet.quiet, true);

// A failing platform says from when its data is.
const failing = buildDigest(
  { agenda: [], changes: [], failing: [{ platform: 'pva', lastSuccessAt: at('2027-01-18T23:05') }, { platform: 'micampus', lastSuccessAt: null }], feedOnly: 2 },
  morning
);
assert.deepEqual(failing.lines, [
  'No pude leer la PVA: lo que dice de la PVA es de ayer, 11:05 p. m.',
  'No he podido leer MiCampus todavía.',
  'Y 2 avisos más en mikampus.',
]);

// Many things are counted, not listed.
const many = buildDigest(
  {
    agenda: [due('T1', '10:00'), due('T2', '11:00'), due('T3', '12:00'), due('T4', '13:00')],
    changes: [],
    failing: [],
    feedOnly: 0,
  },
  morning
);
assert.equal(many.title, 'Martes 19: 4 entregas');
assert.equal(many.lines[0], 'Vencen hoy: T1, 10:00 a. m., T2, 11:00 a. m. y 2 más.');

// Nothing that leaves the laptop carries a grade value: before and after of a
// change never reach the words.
const graded = buildDigest(
  { agenda: [], changes: [{ kind: 'grade_changed', title: 'Parcial', courseLabel: 'Ética', sinceYesterday: true, before: '71.00', after: '88.50' }], failing: [], feedOnly: 0 },
  morning
);
assert.doesNotMatch(JSON.stringify(graded), /71|88|\d+\.\d+/);

// ── When it goes out ───────────────────────────────────────────────────────
const decide = (local, lastDay = null, time = '07:00') => digestDecision({ now: at(local), time, lastDay });
assert.equal(decide('2027-01-19T06:59'), 'wait', 'before the hour it waits');
assert.equal(decide('2027-01-19T07:00'), 'send', 'at the hour it goes out');
assert.equal(decide('2027-01-23T07:00'), 'send', 'weekends too');
assert.equal(decide('2027-01-19T07:01', '2027-01-19'), 'sent', 'once a day, even after a restart');
assert.equal(decide('2027-01-19T11:59'), 'send', 'the laptop woke before noon: still useful');
assert.equal(decide('2027-01-19T12:00'), 'skip', 'after noon it is skipped, never piled up');
assert.equal(decide('2027-01-20T07:00', '2027-01-18'), 'send', 'a skipped day does not stop tomorrow');
assert.equal(decide('2027-01-19T21:30', null, '20:00'), 'send', 'an evening hour keeps two hours of grace');
assert.equal(decide('2027-01-19T22:00', null, '20:00'), 'skip');
assert.equal(decide('2027-01-19T07:30', null, 'basura'), 'send', 'a broken hour falls back to 7:00');

// ── The three apart ────────────────────────────────────────────────────────
const closes = at('2027-01-20T23:59');
const quiz = (attempts) => ({ id: 'q1', title: 'Cuestionario 1', courseLabel: 'Ética', closesAt: closes, attempts });
const none = { dueAt: null };

assert.deepEqual(apartNotices({ quizzes: [quiz(null)], payment: none, appointment: null, digestTime: '07:00' }, closes - HOUR), [], 'attempts unknown: no notice, never guessed');
assert.deepEqual(apartNotices({ quizzes: [quiz(2)], payment: none, appointment: null, digestTime: '07:00' }, closes - HOUR), [], 'two attempts can be undone');
assert.deepEqual(apartNotices({ quizzes: [quiz(1)], payment: none, appointment: null, digestTime: '07:00' }, closes - 25 * HOUR), [], 'more than 24 h before: not yet');
const [quizNotice] = apartNotices({ quizzes: [quiz(1)], payment: none, appointment: null, digestTime: '07:00' }, closes - 23 * HOUR);
assert.equal(quizNotice.title, 'Cuestionario 1 cierra hoy, 11:59 p. m.');
assert.equal(quizNotice.key, `aviso:quiz:q1:${closes}`);
const moved = apartNotices({ quizzes: [{ ...quiz(1), closesAt: closes + 2 * HOUR }], payment: none, appointment: null, digestTime: '07:00' }, closes - HOUR);
assert.notEqual(moved[0].key, quizNotice.key, 'a moved date is a new key, so it warns once more');
assert.deepEqual(apartNotices({ quizzes: [quiz(1)], payment: none, appointment: null, digestTime: '07:00' }, closes + 1), [], 'closed: nothing');

const payDue = at('2027-01-22T23:59');
const [pay] = apartNotices({ quizzes: [], payment: { dueAt: payDue }, appointment: null, digestTime: '07:00' }, payDue - 10 * HOUR);
assert.equal(pay.title, 'Un pago vence hoy');
assert.equal(pay.key, `aviso:pago:${payDue}`);
assert.doesNotMatch(`${pay.title} ${pay.body}`, /RD\$|\$|\d{3,}/, 'a payment notice never carries an amount');
assert.deepEqual(apartNotices({ quizzes: [], payment: { dueAt: payDue }, appointment: null, digestTime: '07:00' }, payDue - 30 * HOUR), []);

// The appointment: MiCampus gives only the day, so both notices go out at the digest hour.
const appointment = { termCode: '3020', startsAt: '2027-01-25', precision: 'date' };
const cita = (local) => apartNotices({ quizzes: [], payment: none, appointment, digestTime: '07:30' }, at(local)).map((n) => n.title);
assert.deepEqual(cita('2027-01-24T07:00'), [], 'the day before, not before the digest hour');
assert.deepEqual(cita('2027-01-24T07:30'), ['Mañana abre tu cita de inscripción']);
assert.deepEqual(cita('2027-01-25T03:00'), [], 'never at midnight');
assert.deepEqual(cita('2027-01-25T07:30'), ['Hoy abre tu cita de inscripción']);
assert.deepEqual(cita('2027-01-26T07:30'), []);
const keys = new Set([
  ...apartNotices({ quizzes: [], payment: none, appointment, digestTime: '07:30' }, at('2027-01-24T08:00')),
  ...apartNotices({ quizzes: [], payment: none, appointment, digestTime: '07:30' }, at('2027-01-25T08:00')),
].map((n) => n.key));
assert.equal(keys.size, 2, 'before and opening are two notices');

// With the hour known (a future MiCampus), it is 24 h before and at the opening.
const timed = { termCode: '3020', startsAt: '2027-01-25T14:00:00-04:00', precision: 'datetime' };
assert.deepEqual(
  apartNotices({ quizzes: [], payment: none, appointment: timed, digestTime: '07:00' }, at('2027-01-24T15:00')).map((n) => n.title),
  ['Tu cita de inscripción abre mañana, 2:00 p. m.']
);
assert.deepEqual(
  apartNotices({ quizzes: [], payment: none, appointment: timed, digestTime: '07:00' }, at('2027-01-25T14:05')).map((n) => n.title),
  ['Tu cita de inscripción ya abrió']
);

console.log('✓ avisos: the digest in the words of the mock, its hour, and the three notices apart');

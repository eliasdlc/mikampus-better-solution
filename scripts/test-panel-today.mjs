// Hoy: "Lo próximo", the agenda of the day and this week, at the edges that
// break a schedule: midnight, a class running now, two things at the same
// minute and an empty term. Every class and task is invented. Pure.
import assert from 'node:assert/strict';
import { agendaOf, nextItem, weekOf } from '../src/shared/panel/today.ts';

const at = (local) => Date.parse(`${local}:00-04:00`);
const MIN = 60_000;

// Tuesday 19 January 2027 (the mock's day).
const klass = (id, days, start, end, extra = {}) => ({
  id,
  courseCode: `TST-${id}`,
  title: `Materia ${id}`,
  component: 'TEO',
  room: 'A-101',
  days,
  start,
  end,
  startDate: null,
  endDate: null,
  ...extra,
});
const task = (id, due, extra = {}) => ({
  id,
  title: `Tarea ${id}`,
  courseLabel: 'Materia de prueba',
  module: 'assign',
  dueAt: at(due),
  cutoffAt: null,
  opensAt: null,
  submitted: false,
  submittedAt: null,
  url: null,
  dateChanged: false,
  ...extra,
});

const classes = [
  klass('metodos', ['Tu', 'Th'], '08:00', '10:00'),
  klass('redes', ['Tu'], '13:00', '15:00'),
  klass('etica', ['Tu'], '16:00', '18:00'),
];

// ── A class running now wins, and counts toward its end ────────────────────
const during = nextItem(classes, [task('t1', '2027-01-19T14:30')], at('2027-01-19T13:50'));
assert.equal(during.id, 'redes');
assert.equal(during.ongoing, true);
assert.equal(during.minutesLeft, 70, 'en curso cuenta hasta que termina');
assert.equal(during.firstStep, null, 'el primer paso no existe en los datos: no se inventa');

// Before the class: the deadline first if it comes first.
const before = nextItem(classes, [task('t1', '2027-01-19T15:30')], at('2027-01-19T15:10'));
assert.equal(before.kind, 'deadline');
assert.equal(before.minutesLeft, 20);
// A delivered task is not "next".
assert.equal(nextItem(classes, [task('t1', '2027-01-19T15:30', { submitted: true })], at('2027-01-19T15:10')).id, 'etica');
assert.equal(nextItem(classes, [], at('2027-01-19T15:10')).minutesLeft, 50);

// Same minute: the class, which takes the time, goes first.
assert.equal(nextItem(classes, [task('t1', '2027-01-19T16:00')], at('2027-01-19T15:10')).kind, 'class');

// The minute a class ends it is no longer next.
assert.equal(nextItem(classes, [], at('2027-01-19T18:00')).id, 'metodos', 'después de la última, la del jueves');
assert.equal(nextItem(classes, [], at('2027-01-19T18:00')).startsAt, '2027-01-21T08:00:00-04:00');

// Empty term: nothing next and an empty day, not an error.
assert.equal(nextItem([], [], at('2027-01-19T12:00')), null);
assert.deepEqual(agendaOf([], [], at('2027-01-19T12:00')), []);
const emptyWeek = weekOf([], at('2027-01-19T12:00'));
assert.equal(emptyWeek.days.length, 6);
assert.ok(emptyWeek.days.every((day) => day.items.length === 0));

// A section outside its dates does not meet.
assert.equal(nextItem([klass('x', ['Tu'], '10:00', '11:00', { endDate: '2027-01-18' })], [], at('2027-01-19T09:00')), null);

// ── The agenda of the day ──────────────────────────────────────────────────
const day = agendaOf(
  classes,
  [
    task('foro', '2027-01-19T09:00', { submitted: true, submittedAt: at('2027-01-19T08:52') }),
    task('taller', '2027-01-19T23:59'),
    task('mismo-minuto', '2027-01-19T16:00'),
    task('manana', '2027-01-20T00:00'),
  ],
  at('2027-01-19T13:50')
);
assert.deepEqual(
  day.map((entry) => `${entry.kind}:${entry.id}`),
  ['class:metodos', 'delivered:foro', 'class:redes', 'class:etica', 'due:mismo-minuto', 'due:taller'],
  'orden de reloj, la clase antes de la entrega al mismo minuto, y la medianoche ya es mañana'
);
assert.equal(day.find((entry) => entry.id === 'redes').ongoing, true, 'la línea de ahora cae en la clase en curso');
assert.equal(day.find((entry) => entry.id === 'metodos').past, true);
assert.equal(day.find((entry) => entry.id === 'foro').submittedAt, '2027-01-19T08:52:00-04:00');

// At 00:00 the new day starts empty of yesterday's 11:59 p. m.
const midnight = agendaOf([], [task('ayer', '2027-01-19T23:59'), task('hoy', '2027-01-20T00:00')], at('2027-01-20T00:00'));
assert.deepEqual(midnight.map((entry) => entry.id), ['hoy']);

// ── This week ──────────────────────────────────────────────────────────────
const NOW = at('2027-01-19T13:50');
const week = weekOf(
  [
    task('cuestionario', '2027-01-21T23:59', { module: 'quiz', opensAt: at('2027-01-20T08:00') }),
    task('informe', '2027-01-21T23:59', { dateChanged: true }),
    task('avance', '2027-01-25T23:59'),
    task('fuera', '2027-01-26T23:59'),
    task('entregada', '2027-01-22T23:59', { submitted: true }),
    task('rescate', '2027-01-18T23:59', { cutoffAt: at('2027-01-20T23:59') }),
    task('a-mismo-minuto', '2027-01-20T23:59'),
    task('rescate-sin-cierre', '2027-01-17T23:59'),
    task('vieja', '2027-01-05T23:59'),
    task('perdida', '2027-01-18T23:59', { cutoffAt: at('2027-01-19T08:00') }),
    task('perdida-ayer', '2027-01-17T23:59', { cutoffAt: at('2027-01-18T23:59') }),
    task('no-se-sabe', '2027-01-18T23:59', { submitted: null, cutoffAt: at('2027-01-19T08:00') }),
  ],
  NOW
);
assert.deepEqual(week.days.map((d) => d.date), ['2027-01-20', '2027-01-21', '2027-01-22', '2027-01-23', '2027-01-24', '2027-01-25']);
assert.deepEqual(week.days.map((d) => d.weekday), ['We', 'Th', 'Fr', 'Sa', 'Su', 'Mo']);
const ids = (d) => d.items.map((item) => `${item.kind}:${item.id}`);
assert.deepEqual(
  ids(week.days[0]),
  ['rescue:rescate', 'due:a-mismo-minuto'],
  'lo que se rescata va el día en que cierra, y al mismo minuto antes que lo demás'
);
assert.deepEqual(ids(week.days[1]), ['quiz:cuestionario', 'due:informe'], 'dos a la misma hora, en orden estable');
assert.equal(week.days[1].items[1].dateChanged, true, 'la fecha nueva se marca en su día');
assert.equal(week.days[1].items[0].attempts, null, 'los intentos no están en los datos');
assert.deepEqual(ids(week.days[5]), ['due:avance']);
assert.ok(!week.days.flatMap(ids).some((id) => id.includes('fuera') || id.includes('entregada')));
assert.deepEqual(week.rescue.map((item) => item.id), ['rescate-sin-cierre'], 'sin fecha de cierre se rescata hasta 7 días');
assert.deepEqual(week.lost.map((item) => item.id), ['perdida'], 'lo perdido se ve solo el día en que cerró');
assert.ok(![...week.rescue, ...week.lost].some((item) => item.id === 'no-se-sabe'), 'sin el estado leído nunca se dice perdida');

// ── The account and the evaluation on their day ───────────────────────────
const payment = { label: 'Cuota 2 de 3', dueOn: '2027-01-22', cents: 1845000, currency: 'DOP' };
const evaluations = { pending: 2, dueAt: '2027-01-22T23:59:00-04:00' };
const withAccount = weekOf([task('informe', '2027-01-21T23:59')], NOW, { payment, evaluations });
assert.deepEqual(ids(withAccount.days[2]), ['payment:payment', 'procedure:evaluations'], 'el viernes 22: el pago y la evaluación, en ese orden');
const pay = withAccount.days[2].items[0];
assert.equal(pay.title, 'Cuota 2 de 3');
assert.deepEqual(pay.amount, { cents: 1845000, currency: 'DOP' }, 'el monto viaja en centavos con su moneda');
assert.equal(pay.at, '2027-01-22T23:59:00-04:00', 'el pago vence al final del día');
assert.equal(withAccount.days[2].items[1].count, 2, 'cuántas evaluaciones faltan');
assert.equal(withAccount.days[2].items[1].at, '2027-01-22T23:59:00-04:00');
assert.deepEqual(ids(withAccount.days[1]), ['due:informe'], 'lo demás no se mueve');

// Without a reading of the account nothing appears, and nothing is invented.
for (const none of [undefined, {}, { payment: null, evaluations: null }, { evaluations: { pending: 0, dueAt: null } }]) {
  const bare = weekOf([], NOW, none);
  assert.ok(bare.days.every((d) => d.items.length === 0), 'sin lectura, ni pago ni trámite');
}
// Outside the six days, today or already past: not on this week.
const outside = weekOf([], NOW, {
  payment: { ...payment, dueOn: '2027-02-19' },
  evaluations: { pending: 1, dueAt: '2027-01-19T23:59:00-04:00' },
});
assert.ok(outside.days.every((d) => d.items.length === 0), 'más allá de la semana o hoy mismo no entra');
// A pending evaluation with no closing date has no day to sit on.
assert.ok(weekOf([], NOW, { evaluations: { pending: 1, dueAt: null } }).days.every((d) => d.items.length === 0));

// Ahora lists what the student can start in the PVA: a payment or an evaluation
// of MiCampus on the week is not one of those.
const { tasksFrom } = await import('../web/src/panel/ahora/tasks.ts');
assert.deepEqual(
  tasksFrom({ agenda: [], week: withAccount }, NOW).map((t) => t.key),
  ['informe'],
  'el pago y la evaluación no son tareas de Ahora'
);

console.log('✓ panel: Hoy con lo próximo, el día y la semana en los bordes del reloj');

// Cambios: what moved between two reads, what is new and what is "desde ayer".
// Pure.
import assert from 'node:assert/strict';
import { NO_HOLDS, buildChanges, diffSnapshot, isChangeId } from '../src/shared/panel/changes.ts';

const at = (local) => Date.parse(`${local}:00-04:00`);
const HOUR = 3_600_000;

const entry = (key, kind, value, label = key) => ({ key, kind, value, label, courseId: null });

// ── The first read seeds and says nothing ──────────────────────────────────
const first = [entry('deadline:1', 'deadline', '100'), entry('class:1', 'class', 'Tu 13:00 A-101'), entry('hold:H1', 'hold', 'Deuda')];
assert.deepEqual(diffSnapshot([], first), [], 'la primera lectura no llena el historial');

// ── A moved date, a changed room, a new and a cleared hold ─────────────────
const second = [
  entry('deadline:1', 'deadline', '200'),
  entry('deadline:2', 'deadline', '300'),
  entry('class:1', 'class', 'Tu 13:00 A-204'),
  entry('hold:H2', 'hold', 'Documento pendiente'),
];
const found = diffSnapshot(first, second).map((c) => `${c.kind}:${c.subjectKey}:${c.before}>${c.after}`);
assert.deepEqual(found.sort(), [
  'date_moved:deadline:1:100>200',
  'hold_added:hold:H2:null>Documento pendiente',
  'hold_removed:hold:H1:Deuda>null',
  'schedule_changed:class:1:Tu 13:00 A-101>Tu 13:00 A-204',
]);
assert.ok(!found.some((c) => c.includes('deadline:2')), 'una tarea nueva la dice pva_alert, no la foto');

// A kind that comes back empty is an empty read, not everything removed.
assert.deepEqual(diffSnapshot(first, [entry('deadline:1', 'deadline', '100')]), []);

// "Read, and there are none" is a reading: the first hold and the last one count.
const debt = entry('hold:H1', 'hold', 'Deuda');
const holdsMoved = (before, now) => diffSnapshot(before, now).map((c) => `${c.kind}:${c.subjectKey}`);
assert.deepEqual(holdsMoved([], [NO_HOLDS]), []);
assert.deepEqual(holdsMoved([NO_HOLDS], [debt]), ['hold_added:hold:H1']);
assert.deepEqual(holdsMoved([debt], [NO_HOLDS]), ['hold_removed:hold:H1']);
assert.deepEqual(holdsMoved([NO_HOLDS], [NO_HOLDS]), []);

// ── New until opened or a day passes; desde ayer counts from 00:00 of yesterday ─
const NOW = at('2027-01-19T13:50');
const row = (id, detected, seenAt = null) => ({
  id,
  kind: 'grade_new',
  title: id,
  courseId: 1,
  courseLabel: 'Materia de prueba',
  platform: 'pva',
  subjectKey: id,
  before: null,
  after: '10',
  detectedAt: at(detected),
  seenAt,
});
const history = buildChanges(
  [
    row('grade:1', '2027-01-19T09:12'),
    row('grade:2', '2027-01-19T09:00', at('2027-01-19T10:00')),
    row('grade:3', '2027-01-18T00:00'),
    row('grade:4', '2027-01-17T23:59'),
    row('grade:5', '2027-01-12T13:51'),
    row('grade:6', '2027-01-12T13:50'),
  ],
  NOW
);
assert.deepEqual(history.items.map((c) => c.id), ['grade:1', 'grade:2', 'grade:3', 'grade:4', 'grade:5'], 'a los 7 días sale del historial');
assert.equal(history.items[0].isNew, true);
assert.equal(history.items[1].isNew, false, 'abierto ya no es nuevo');
assert.equal(history.items[2].isNew, false, 'pasado un día ya no es nuevo');
assert.equal(history.items[0].screen, 'notas', 'cada cambio dice a qué pantalla pertenece');
assert.equal(history.sinceYesterday, 3, 'desde ayer a las 00:00, no desde la última visita');
assert.equal(history.items[3].sinceYesterday, false);
assert.equal(buildChanges([row('grade:1', '2027-01-18T14:00')], at('2027-01-19T13:59')).items[0].isNew, true, '23 h 59 min sigue siendo nuevo');

assert.ok(isChangeId('grade:12'));
assert.ok(isChangeId('panel:3'));
assert.ok(!isChangeId('grade:0'));
assert.ok(!isChangeId('pva:1'));
assert.ok(!isChangeId('alert:1; DROP TABLE'));

console.log('✓ panel: Cambios con fechas movidas, lo nuevo y desde ayer');

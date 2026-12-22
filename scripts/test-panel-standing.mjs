// "¿Voy a pasar?": the verdict per course against 70 of 100, and the cases
// where the gradebook does not let mikampus know, which are said, never guessed.
// Every course and number is invented. Pure.
import assert from 'node:assert/strict';
import { courseStanding, exampleToPass, gradeReportUrl, mostUrgent, sortByUrgency } from '../src/shared/panel/standing.ts';

let next = 1;
const item = (grademax, raw = null, extra = {}) => ({
  id: next++,
  name: `Item ${next}`,
  itemtype: 'mod',
  grademin: 0,
  grademax,
  scaleid: null,
  gradable: true,
  hidden: false,
  raw,
  gradedAt: raw === null ? null : 1,
  dueAt: null,
  feedback: null,
  ...extra,
});
const total = (grademax = 100) => item(grademax, null, { itemtype: 'course' });
const round = (value) => Math.round(value);

// The mock's Bases de datos II: 16 of 25 graded, needs 54 of 75 (72 %).
const bd = courseStanding([item(15, 10), item(5, 2.5), item(5, 3.5), item(5), item(5), item(25), item(20), item(20), total()]);
assert.equal(bd.verdict, 'pide_subir');
assert.equal(bd.earned, 16);
assert.equal(bd.graded, 25);
assert.equal(bd.remaining, 75);
assert.equal(bd.needed, 54);
assert.equal(round(bd.averagePct), 64);
assert.equal(round(bd.neededPct), 72);

// 70 now and 70 needed: justo. 73 now and 69 needed: still justo (under 5 points).
assert.equal(courseStanding([item(20, 14), item(80), total()]).verdict, 'justo');
assert.equal(courseStanding([item(15, 11), item(85), total()]).verdict, 'justo');
// 80 now and 68 needed: a tu ritmo.
assert.equal(courseStanding([item(15, 12), item(85), total()]).verdict, 'a_tu_ritmo');

// More needed than what is left: ya no alcanza.
const lost = courseStanding([item(60, 5), item(40), total()]);
assert.equal(lost.verdict, 'ya_no_alcanza');
assert.equal(lost.neededPct, null);

// Everything graded and passed: nothing more is needed.
const done = courseStanding([item(50, 40), item(50, 45), total()]);
assert.equal(done.verdict, 'a_tu_ritmo');
assert.equal(done.needed, 0);

// A hidden grade is not graded yet.
const hidden = courseStanding([item(50, 50, { hidden: true }), item(50, 30), total()]);
assert.equal(hidden.graded, 50);
assert.equal(hidden.earned, 30);

// The cases that cannot be known. Each says why and gives no number.
const unknown = (items) => {
  const s = courseStanding(items);
  assert.equal(s.verdict, 'no_se_sabe');
  assert.equal(s.needed === null || s.reason === 'nada_evaluado', true);
  return s.reason;
};
assert.equal(unknown([total()]), 'sin_items');
assert.equal(unknown([item(50, 40), item(50)]), 'sin_total');
assert.equal(unknown([item(30, 20), item(30), total()]), 'pesos_no_cuadran', 'los ítems no suman el total');
assert.equal(unknown([item(50, 40, { scaleid: 3 }), item(50), total()]), 'escala');
assert.equal(unknown([item(50, 40, { grademin: 10 }), item(50), total()]), 'minimo_distinto');
const fresh = courseStanding([item(50), item(50), total()]);
assert.equal(fresh.reason, 'nada_evaluado', 'sin nada evaluado no hay ritmo que comparar');
assert.equal(fresh.neededPct, 70, 'pero sí se sabe cuánto hace falta');
// A total on another scale is fine when the items add up to it.
assert.equal(courseStanding([item(10, 9), item(10), total(20)]).verdict, 'a_tu_ritmo');
// Items that do not count (outcomes, ungradable) stay out of the sums.
assert.equal(courseStanding([item(100, 80), item(50, null, { gradable: false }), item(5, null, { itemtype: 'outcome' }), total()]).verdict, 'a_tu_ritmo');

// The example of how to get there: small items at a round figure each, the rest
// carries what is left. The mock's Bases de datos II: 4 of 5 in each taller and
// 46 of 65 between the three big ones.
const named = (name, max, raw = null) => item(max, raw, { name });
const bdItems = [
  named('Quiz 1', 15, 10), named('Taller 2', 5, 2.5), named('Taller 1', 5, 3.5), named('Taller 3', 5), named('Taller 4', 5),
  named('Parcial', 25), named('Proyecto final', 20), named('Examen final', 20), total(),
];
const ex = exampleToPass(bdItems);
assert.equal(ex.kind, 'split');
assert.deepEqual(ex.small, { label: 'Taller', count: 2, each: 4, max: 5 });
assert.deepEqual(ex.big, { names: ['Parcial', 'Proyecto final', 'Examen final'], needed: 46, max: 65 });
// One kind of item left: the plain share.
assert.deepEqual(exampleToPass([named('Final', 50), named('Parcial', 50, 40), total()]), { kind: 'plain', needed: 30, remaining: 50 });
// Nothing to say when it is already reached, unreachable or unknown.
assert.equal(exampleToPass([named('A', 70, 70), named('B', 30), total()]), null, 'ya llegó: no hay ejemplo');
assert.equal(exampleToPass([named('A', 50, 10), named('B', 50), total()]), null, 'ya no alcanza: no hay ejemplo');
assert.equal(exampleToPass([named('A', 30), total()]), null, 'no se sabe: no hay ejemplo');

const worst = mostUrgent([
  { name: 'a', standing: done },
  { name: 'b', standing: bd },
  { name: 'c', standing: fresh },
]);
assert.equal(worst.name, 'b', 'la tarjeta de Notas lleva la materia que más pide');

assert.deepEqual(
  sortByUrgency([{ name: 'a', standing: done }, { name: 'c', standing: fresh }, { name: 'b', standing: bd }]).map((c) => c.name),
  ['b', 'c', 'a'],
  'Notas lista primero la que más pide'
);

// Same verdict: the thinner margin over what is needed comes first (Ética 70 vs 70 before Métodos 73 vs 69).
const margin = (name, raw) => ({ name, standing: courseStanding([item(15, raw), item(85), total()]) });
assert.deepEqual(
  sortByUrgency([margin('amplio', 15), margin('justo', 10.5), margin('medio', 12)]).map((c) => c.name),
  ['justo', 'medio', 'amplio'],
  'con el mismo veredicto va primero la que menos margen tiene'
);

// The link to the grade report in the PVA: http(s) only, built from the site
// address the PVA client already knows, and never with a login or a token.
assert.equal(gradeReportUrl('https://pva.example.test/moodle', 502), 'https://pva.example.test/moodle/grade/report/user/index.php?id=502');
assert.equal(gradeReportUrl('https://pva.example.test/moodle/', 7), 'https://pva.example.test/moodle/grade/report/user/index.php?id=7');
assert.equal(
  gradeReportUrl('https://user:secret@pva.example.test/moodle?wstoken=abc#x', 7),
  'https://pva.example.test/moodle/grade/report/user/index.php?id=7',
  'ni usuario, ni clave, ni token, ni fragmento'
);
assert.equal(gradeReportUrl('javascript:alert(1)', 7), null);
assert.equal(gradeReportUrl('file:///etc/passwd', 7), null);
assert.equal(gradeReportUrl('no es una url', 7), null);
assert.equal(gradeReportUrl(null, 7), null);
assert.equal(gradeReportUrl('https://pva.example.test', 'x'), null, 'a course id is a whole number');

console.log('✓ panel: ¿voy a pasar? por materia, y lo que no se sabe se dice');

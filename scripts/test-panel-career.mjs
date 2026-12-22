// Carrera: the credit bar (approved, in progress, pending), the projected
// percentage, the exempted courses and the map by pensum year and cycle.
// Every course and number is invented (the mock: 136 of 220, 20 in progress). Pure.
import assert from 'node:assert/strict';
import { creditBreakdown, exemptCourses, projectedPercent, segmentPercents, termMap } from '../src/shared/panel/career.ts';

const course = (code, status, units, extra = {}) => ({
  code, subject: 'TST', catalogNbr: code.slice(4), title: code, units, status,
  takenTerm: null, grade: null, courseId: null, offered: false, isCandidate: false, ...extra,
});
const group = (kind, extra = {}) => ({
  id: 1, kind, label: kind, year: null, period: null, satisfied: false, collapsed: false, position: 0,
  units: { required: null, taken: null, needed: null }, courses: { required: null, taken: null, needed: null },
  gpaActual: null, items: [], children: [], ...extra,
});
const period = (year, p, items) =>
  group('periodo', { year, period: p, children: [group('obligatorios', { items })] });

const root = group('root', {
  units: { required: 220, taken: 136, needed: 84 },
  children: [
    period(1, 1, [
      course('TST-101', 'taken', 4, { takenTerm: 'Septiembre de 2024', grade: 'A' }),
      course('TST-102', 'taken', 0, { takenTerm: 'Septiembre de 2024', grade: 'EXO' }),
    ]),
    period(1, 2, [course('TST-103', 'taken', 4, { takenTerm: 'Enero de 2025', grade: 'B' })]),
    period(2, 1, [
      course('TST-201', 'in_progress', 12, { takenTerm: 'Enero de 2027' }),
      course('TST-202', 'in_progress', 8, { takenTerm: 'Enero de 2027' }),
      // The same course shows up in an elective group too: it counts once.
      course('TST-202', 'in_progress', 8, { takenTerm: 'Enero de 2027', isCandidate: true }),
    ]),
  ],
});

const b = creditBreakdown(root);
assert.deepEqual(b, { required: 220, taken: 136, inProgress: 20, pending: 64 });
assert.equal(projectedPercent(b), 71, '(136 + 20) / 220');
assert.deepEqual(segmentPercents(b), { taken: 62, inProgress: 9, pending: 29 });
assert.equal(segmentPercents(b).taken + segmentPercents(b).inProgress + segmentPercents(b).pending, 100);

// Unknown totals are unknown, never zero.
assert.equal(creditBreakdown(group('root')), null);
assert.equal(creditBreakdown(group('root', { units: { required: 220, taken: null, needed: null } })), null);
assert.equal(projectedPercent(null), null);
assert.equal(segmentPercents(null), null);
// More in progress than is left cannot push the pending below zero.
assert.equal(creditBreakdown(group('root', { units: { required: 10, taken: 8, needed: 2 }, children: [period(1, 1, [course('TST-301', 'in_progress', 6)])] })).pending, 0);

// Exempted: the report marks them with the grade EXO and 0 credits.
assert.deepEqual(exemptCourses(root).map((c) => c.code), ['TST-102']);

// The map: past and current cycles come from the tree, future ones from the path.
const path = {
  available: true,
  terms: [
    {
      index: 1, label: 'Abril de 2027', credits: 4,
      courses: [{ code: 'TST-301', title: 'Redes II', credits: 4, kind: 'obligatoria', blockLabel: 'Año 2 Período 2', unlocks: 2, chainLength: 1, critical: false, requiredBy: null, conditionalOn: [] }],
    },
  ],
};
const map = termMap(root, path, { currentTermLabel: 'Enero de 2027' });
assert.deepEqual(map.map((t) => [t.cycle, t.state, t.credits, t.year]), [
  ['2024-3', 'aprobado', 4, 1],
  ['2025-1', 'aprobado', 4, 1],
  ['2027-1', 'en_curso', 20, 2],
  ['2027-2', 'estimado', 4, 2],
]);
assert.deepEqual(map[0].courses.map((c) => [c.code, c.exempt]), [['TST-101', false], ['TST-102', true]]);
assert.equal(map[2].courses.length, 2, 'a course repeated in an elective group shows once');
assert.equal(map[3].courses[0].unlocks, 2);
// Without a path (not available) the map ends at the current cycle.
assert.equal(termMap(root, { available: false, terms: [] }, { currentTermLabel: 'Enero de 2027' }).length, 3);
assert.equal(termMap(root, null, {}).length, 3);

console.log('✓ panel: carrera, barra de créditos, proyectado, exoneradas y mapa por ciclo');

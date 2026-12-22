// What approving a course opens: the names, and the whole chain behind them.
// The mock's "Ingeniería de software I destraba 4: abre Ingeniería de software
// II, y por ella Calidad de software, Práctica profesional y Trabajo de grado".
// Every course is invented. Pure.
import assert from 'node:assert/strict';
import { unlockChain } from '../src/shared/eligibility.ts';
import { buildDegreePath } from '../src/shared/degreePath.ts';

const rule = (code, title, prereqs = []) => ({
  code, portalId: '0', title, theory: 3, practice: 0, units: 4, year: 1, period: 1, electiveOf: null, prereqs, coreqs: [],
});
const plan = (rules) => ({ plan: 'TST-2022', issuedAt: null, courses: Object.fromEntries(rules.map((r) => [r.code, r])), gates: [] });

const rules = [
  rule('TST-1', 'Ingeniería de software I'),
  rule('TST-2', 'Ingeniería de software II', ['TST-1']),
  rule('TST-3', 'Calidad de software', ['TST-2']),
  rule('TST-4', 'Práctica profesional', ['TST-2']),
  rule('TST-5', 'Trabajo de grado', ['TST-2', 'TST-4']),
  rule('TST-6', 'Redes I'),
  rule('TST-7', 'Redes II', ['TST-6']),
  rule('TST-8', 'Ética profesional'),
];
const p = plan(rules);
const all = new Set(rules.map((r) => r.code));

// Direct dependents first, then what follows from them, each course once.
assert.deepEqual(unlockChain(p, 'TST-1', all), { direct: ['TST-2'], chain: ['TST-3', 'TST-4', 'TST-5'] });
assert.deepEqual(unlockChain(p, 'TST-2', all), { direct: ['TST-3', 'TST-4', 'TST-5'], chain: [] });
assert.deepEqual(unlockChain(p, 'TST-8', all), { direct: [], chain: [] }, 'a course nothing waits for opens nothing');
// A course already approved does not count as something still to open.
assert.deepEqual(unlockChain(p, 'TST-1', new Set(['TST-2', 'TST-3'])), { direct: ['TST-2'], chain: ['TST-3'] });
// Without the plan there are no prerequisites: it says nothing.
assert.deepEqual(unlockChain(null, 'TST-1', all), { direct: [], chain: [] });

// Through the degree path: the courses in progress carry their names too.
const item = (code, title, status) => ({
  code, subject: 'TST', catalogNbr: code.slice(4), title, units: 4, status, takenTerm: null, grade: null, courseId: null,
  offered: false, isCandidate: false,
});
const group = (kind, extra) => ({
  id: 1, kind, label: kind, year: null, period: null, satisfied: false, collapsed: false, position: 0,
  units: { required: null, taken: null, needed: null }, courses: { required: null, taken: null, needed: null },
  gpaActual: null, items: [], children: [], ...extra,
});
const tree = group('root', {
  children: [
    group('periodo', {
      year: 1, period: 1,
      children: [
        group('obligatorios', {
          items: [
            item('TST-1', 'Ingeniería de software I', 'in_progress'),
            item('TST-2', 'Ingeniería de software II', 'pending'),
            item('TST-3', 'Calidad de software', 'pending'),
            item('TST-4', 'Práctica profesional', 'pending'),
            item('TST-5', 'Trabajo de grado', 'pending'),
          ],
        }),
      ],
    }),
  ],
});
const result = buildDegreePath({
  requirements: tree, plan: p, standing: { approved: new Set(), inProgress: new Set(['TST-1']), approvedUnits: 40 },
  maxCredits: 22, startTerm: 'Abril de 2027',
});
assert.deepEqual(result.inProgress, [
  { code: 'TST-1', title: 'Ingeniería de software I', credits: 4, opens: { direct: ['Ingeniería de software II'], chain: ['Calidad de software', 'Práctica profesional', 'Trabajo de grado'] } },
]);
const second = result.terms.flatMap((t) => t.courses).find((c) => c.code === 'TST-2');
assert.deepEqual(second.opens, { direct: ['Calidad de software', 'Práctica profesional', 'Trabajo de grado'], chain: [] });
assert.deepEqual(result.bottlenecks.find((b) => b.code === 'TST-2').opens, second.opens);
// No plan, no names: the fields exist and are empty.
const blind = buildDegreePath({
  requirements: tree, plan: null, standing: { approved: new Set(), inProgress: new Set(['TST-1']), approvedUnits: 40 },
  maxCredits: 22, startTerm: 'Abril de 2027',
});
assert.deepEqual(blind.inProgress[0].opens, { direct: [], chain: [] });

console.log('✓ panel: lo que destraba cada materia, con sus nombres y toda la cadena');

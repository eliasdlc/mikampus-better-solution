// Proyecciones de índice (Fase 10, §12.7). El gate: los números cuadran a mano
// contra el histórico de los fixtures (400 puntos / 139 créditos al índice en
// recon-course-history.html, 85 créditos faltantes en recon-advisement.html,
// ambos sintéticos), y el veredicto "inalcanzable" solo aparece cuando de
// verdad ni todo A alcanza. La política de repetición ya está verificada
// (PUCMM promedia; ver src/shared/gpa.ts y test-grades-parser.mjs).

import assert from 'node:assert/strict';
import { projectGpa, projectFinalGpa, feasibilityForGoal, roundGpa } from '../src/shared/gpa.ts';

const historico = { gradePoints: 400, unitsTowardGpa: 139 };
const FALTAN = 85;

// ── El abanico honesto ───────────────────────────────────────────────────────
const fan = projectFinalGpa(historico, FALTAN);
assert.equal(fan.remainingCredits, 85);
assert.equal(fan.current, 2.9, 'índice actual redondeado como el portal (400/139 = 2.878 → 2.9)');
// todo A: (400 + 85·4) / (139 + 85) = 740/224 = 3.304 → 3.3
assert.equal(fan.best, 3.3, 'mejor caso: todo A en lo que falta');
// mantener histórico es un punto fijo: terminás en tu mismo índice
assert.equal(fan.maintain, 2.9, 'si mantenés tu promedio, terminás igual');
// todo C: (400 + 85·2) / 224 = 570/224 = 2.545 → 2.5
assert.equal(fan.floor, 2.5, 'piso razonable: todo C, no todo F');
assert.ok(fan.floor <= fan.maintain && fan.maintain <= fan.best, 'el abanico está ordenado');
assert.equal(roundGpa(400 / 139), 2.9, 'el redondeo del abanico es el del portal');

// projectGpa exacto (sin redondear) para el caso "mantener"
const exactMaintain = projectGpa(historico, FALTAN, historico.gradePoints / historico.unitsTowardGpa);
assert.ok(
  Math.abs(exactMaintain - historico.gradePoints / historico.unitsTowardGpa) < 1e-9,
  'mantener es punto fijo exacto'
);

// ── Veredictos de meta ───────────────────────────────────────────────────────
// req(T) = (T·224 − 400) / 85
const t30 = feasibilityForGoal(historico, FALTAN, 3.0);
assert.equal(t30.verdict, 'reachable');
assert.ok(Math.abs(t30.requiredAverage - 272 / 85) < 1e-9, '3.0 exige 3.20 de promedio (≈ B)');

const t32 = feasibilityForGoal(historico, FALTAN, 3.2);
assert.equal(t32.verdict, 'tight', '3.2 exige 3.73, por encima del umbral de 3.7');

const t35 = feasibilityForGoal(historico, FALTAN, 3.5);
assert.equal(t35.verdict, 'unreachable', '3.5 exige 4.52 > 4: ni con todo A');
assert.ok(t35.requiredAverage > 4, 'el promedio exigido supera el máximo de la escala');

const t15 = feasibilityForGoal(historico, FALTAN, 1.5);
assert.equal(t15.verdict, 'secured', '1.5 se sostiene aunque saques F en todo lo que falta');

// ── Bordes ───────────────────────────────────────────────────────────────────
// Sin créditos por delante: la meta ya está decidida contra el índice del portal.
const done = feasibilityForGoal(historico, 0, 2.9);
assert.equal(done.verdict, 'met');
assert.equal(done.requiredAverage, null, 'sin créditos restantes no hay promedio que exigir');
assert.equal(feasibilityForGoal(historico, 0, 3.0).verdict, 'unreachable', 'sin créditos, 3.0 ya no se alcanza');

// Estudiante sin notas (onboarding): no hay índice, pero sí se puede proyectar.
const fresh = { gradePoints: 0, unitsTowardGpa: 0 };
const fanFresh = projectFinalGpa(fresh, FALTAN);
assert.equal(fanFresh.current, null, 'sin créditos calificados no hay índice, no es 0.00');
assert.equal(fanFresh.best, 4.0, 'todo A desde cero da 4.0');
assert.equal(fanFresh.maintain, null, 'no hay histórico que mantener');
assert.equal(projectGpa(fresh, 0, 4), null, 'sin créditos de ningún tipo no hay proyección');

console.log('✓ proyecciones: abanico 3.3/2.9/2.5 sobre 85 faltantes, veredictos reachable/tight/unreachable/secured/met');

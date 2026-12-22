// How a change reads in Cambios and in the "Desde ayer" line of Ahora: the
// sentence of each kind, when it happened, where it lives and the two groups.
// Pure: nothing reaches the network, and a missing value stays missing.
import assert from 'node:assert/strict';

const { describeChange, whenLabel, placeOf, platformLabel, sinceYesterdayLine, groupChanges } = await import(
  '../web/src/panel/cambios/text.ts'
);

const change = (kind, extra = {}) => ({
  id: 'panel:1', kind, title: 'Informe 1', courseId: 504, courseLabel: 'Redes I', platform: 'pva', subjectKey: 'x', before: null, after: null,
  screen: 'hoy', detectedAt: '2027-01-19T09:12:00-04:00', seenAt: null, isNew: true, sinceYesterday: true, ...extra,
});

// ── One sentence per kind ──────────────────────────────────────────────────
assert.deepEqual(describeChange(change('grade_new', { title: 'Quiz 1', after: '10' })), { headline: 'Redes I: nota nueva en Quiz 1', detail: 'Nota: 10' });
assert.deepEqual(describeChange(change('grade_new', { title: 'Quiz 1' })), { headline: 'Redes I: nota nueva en Quiz 1', detail: null }, 'sin nota no se inventa una');
assert.equal(describeChange(change('grade_changed', { before: '10', after: '12' })).detail, 'Antes 10, ahora 12');
assert.equal(describeChange(change('assignment_new')).headline, 'Redes I: tarea nueva, Informe 1');
assert.equal(describeChange(change('assignment_new', { courseLabel: null })).headline, 'Tarea nueva: Informe 1');
assert.equal(describeChange(change('announcement', { title: 'La clase es en el A-204' })).headline, 'Redes I: La clase es en el A-204');
// The date moved: the ledger keeps seconds, the screen says days in Santo Domingo.
const moved = describeChange(change('date_moved', { before: String(Date.parse('2027-01-20T23:59:00-04:00') / 1000), after: String(Date.parse('2027-01-21T23:59:00-04:00') / 1000) }));
assert.equal(moved.headline, 'Redes I movió la fecha de Informe 1');
assert.equal(moved.detail, 'Del mié 20 ene al jue 21 ene, 11:59 p. m.');
assert.equal(describeChange(change('date_moved')).detail, null);
assert.equal(describeChange(change('schedule_changed', { title: 'Redes I, TEO', before: 'Tu 13:00-15:00 B-110', after: 'Tu 13:00-15:00 B-204' })).detail, 'Antes: Tu 13:00-15:00 B-110. Ahora: Tu 13:00-15:00 B-204');
assert.equal(describeChange(change('schedule_changed', { before: null, after: 'Tu 13:00-15:00' })).detail, 'Ahora: Tu 13:00-15:00');
assert.equal(describeChange(change('schedule_changed', { before: 'Tu 13:00-15:00', after: null })).detail, 'Ya no aparece: Tu 13:00-15:00');
assert.equal(describeChange(change('hold_added', { title: 'Documento pendiente', courseLabel: null })).headline, 'Nueva retención: Documento pendiente');
assert.equal(describeChange(change('hold_removed', { title: 'Documento pendiente', courseLabel: null })).headline, 'Ya no aparece la retención: Documento pendiente');
// Text from the platform stays text: nothing here builds markup.
assert.equal(describeChange(change('announcement', { title: '<b>hola</b>' })).headline, 'Redes I: <b>hola</b>');

// ── When ───────────────────────────────────────────────────────────────────
assert.equal(whenLabel('2027-01-19T09:12:00-04:00', '2027-01-19'), 'hoy, 9:12 a. m.');
assert.equal(whenLabel('2027-01-18T18:40:00-04:00', '2027-01-19'), 'ayer, 6:40 p. m.');
assert.equal(whenLabel('2027-01-17T10:00:00-04:00', '2027-01-19'), 'dom 17 ene');

// ── Where it lives, and on which platform ──────────────────────────────────
assert.deepEqual(placeOf(change('grade_new', { screen: 'notas' })), { to: '/notas/504', label: 'Ver en Notas' });
assert.deepEqual(placeOf(change('grade_new', { screen: 'notas', courseId: null })), { to: '/notas', label: 'Ver en Notas' });
assert.deepEqual(placeOf(change('date_moved')), { to: '/hoy', label: 'Ver en Esta semana' });
assert.deepEqual(placeOf(change('schedule_changed')), { to: '/hoy', label: 'Ver en Hoy' });
assert.deepEqual(placeOf(change('hold_added', { screen: 'tramites' })), { to: '/tramites', label: 'Ver en Trámites' });
assert.deepEqual(placeOf(change('announcement', { screen: 'ahora' })), { to: '/hoy/aula', label: 'Ver en la PVA' });
assert.equal(platformLabel('pva'), 'PVA');
assert.equal(platformLabel('micampus'), 'MiCampus');

// ── The line of Ahora: it counts, in words, and says nothing when nothing moved ─
const items = [
  change('grade_new'), change('date_moved'), change('announcement'),
  change('grade_new', { sinceYesterday: false }),
];
assert.equal(sinceYesterdayLine(items), '1 nota nueva, 1 fecha movida y 1 aviso, ya marcados donde viven.');
assert.equal(sinceYesterdayLine([change('grade_new'), change('grade_new'), change('hold_added')]), '2 notas nuevas y 1 retención nueva, ya marcados donde viven.');
assert.equal(sinceYesterdayLine([change('schedule_changed')]), '1 cambio de horario, ya marcado donde vive.');
assert.equal(sinceYesterdayLine([change('grade_new', { sinceYesterday: false })]), 'Nada cambió.');
assert.equal(sinceYesterdayLine([]), 'Nada cambió.');

// ── The two groups of the history, newest first, no counter ────────────────
const groups = groupChanges(items);
assert.deepEqual(groups.map((g) => [g.title, g.items.length]), [['Desde ayer', 3], ['Antes, esta semana', 1]]);
assert.deepEqual(groupChanges([change('grade_new', { sinceYesterday: false })]).map((g) => g.title), ['Antes, esta semana'], 'un grupo vacío no sale');
assert.deepEqual(groupChanges([]), []);

console.log('✓ panel Cambios: frases por tipo, cuándo, dónde vive y los dos grupos');

import { chromium } from 'playwright';
import { browserLaunchOptions } from '../src/browser.js';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {
  extractCourseHistory,
  parseCourseHistory,
  extractGradeStats,
  parseGradeStats,
  checkAgainstPortal,
  extractTermChoices,
  latestGradedChoice,
  termSummaries,
} from '../src/peoplesoft/grades.js';
import { summarizeGrades, countsTowardGpa, formatGpa, sortTermLabels } from '../src/shared/gpa.ts';

// Corre el parser de notas contra HTML volcado del portal, sin tocarlo. La
// estructura es la del portal; las notas, los términos y los totales son
// sintéticos (fixtures/manifest.json): los años van corridos +28 y las notas
// son inventadas, con los totales del portal recalculados para que cuadren.
const browser = await chromium.launch(await browserLaunchOptions());
const page = await browser.newPage();

// ── Course History: el histórico completo ───────────────────────────────────
await page.setContent(await readFile('fixtures/recon-course-history.html', 'utf8'));

const raw = await page.evaluate(extractCourseHistory);
assert.equal(raw.rows.length, 52, '52 materias en el histórico');

// La trampa de los wrappers $span$: `[id^="CRSE_NAME$"]` también atraparía
// CRSE_NAME$span$N y duplicaría cada fila. Si alguien afloja el regex de id,
// esto salta a 104.
assert.ok(
  raw.rows.every((r) => r.rawName),
  'toda fila trae su código; ninguna es un wrapper $span$ colado'
);

const courses = parseCourseHistory(raw.rows, { knownSubjects: ['ICC', 'ESG', 'ART', 'DEP', 'ET', 'ILE', 'GFA', 'IIS', 'FIS', 'MAT'] });
assert.equal(courses.length, 52, 'las 52 filas parsean');

const estados = {};
for (const c of courses) estados[c.status] = (estados[c.status] ?? 0) + 1;
assert.equal(estados.in_progress, 5, '5 materias en curso (sin nota todavía)');
assert.equal(estados.transferred, 1, '1 materia convalidada');
assert.equal(estados.taken, 46, '46 materias cursadas');

// El estado sale del alt del icono, y una materia en curso no tiene nota.
const enCurso = courses.filter((c) => c.status === 'in_progress');
assert.ok(
  enCurso.every((c) => c.grade === null),
  'ninguna materia en curso trae nota'
);

// ── La escala, contrastada con los totales del propio portal ────────────────
// Esto es lo que sostiene el simulador what-if: si la escala o las reglas de
// qué cuenta estuvieran mal, estos números no darían.
const summary = summarizeGrades(courses);
assert.equal(summary.unitsTowardGpa, 139, 'los créditos para índice dan los 139 del portal');
assert.equal(summary.gradePoints, 400, 'los puntos dan los 400 del portal');
assert.equal(summary.unitsPassed, 127, 'los créditos aprobados dan los 127 del portal');
assert.ok(Math.abs(summary.gpa - 2.878) < 0.001, '400/139 = 2.878');
assert.equal(formatGpa(summary.gpa), '2.900', 'redondeado como lo publica el portal');

// S, R y EXO no entran al índice. Los 12 créditos en R son exactamente la
// diferencia entre los 151 créditos cursados y los 139 que cuentan: si alguien
// los mete, el índice se desploma y estos totales dejan de cuadrar.
assert.ok(!countsTowardGpa('R'), 'una retirada no cuenta');
assert.ok(!countsTowardGpa('S'), 'un satisfactorio no cuenta');
assert.ok(!countsTowardGpa('EXO'), 'una convalidada no cuenta');
assert.ok(countsTowardGpa('F'), 'una reprobada SÍ cuenta (con 0 puntos)');

const cursadas = courses.filter((c) => c.status === 'taken');
const todosLosCreditos = cursadas.reduce((s, c) => s + (c.units ?? 0), 0);
assert.equal(todosLosCreditos, 151, 'cursó 151 créditos');
assert.equal(todosLosCreditos - summary.unitsTowardGpa, 12, 'los 12 créditos que no cuentan son los retirados');
assert.equal(
  todosLosCreditos - summary.unitsTowardGpa,
  cursadas.filter((c) => c.grade === 'R').reduce((s, c) => s + c.units, 0),
  'y son exactamente la suma de las retiradas'
);

// Una F no es lo mismo que una materia sin nota: cuenta créditos y 0 puntos.
const reprobadas = cursadas.filter((c) => c.grade === 'F');
assert.equal(reprobadas.length, 3, '3 reprobadas');
assert.equal(
  summary.unitsTowardGpa - summary.unitsPassed,
  reprobadas.reduce((s, c) => s + c.units, 0),
  'la diferencia entre cursados y aprobados son exactamente las reprobadas'
);

// ── Agrupación por término ──────────────────────────────────────────────────
const terms = termSummaries(courses);
assert.equal(terms.length, 10, '10 términos');
assert.equal(terms[0].term, 'Septiembre de 2054', 'el más reciente primero, no el alfabético');
assert.equal(terms.at(-1).term, 'Septiembre de 2051', 'y el más viejo último');

// Ordenar por texto pondría "Abril de 2054" antes que "Enero de 2054" y
// "Septiembre de 2051" después de todo: el sparkline saldría al azar.
const ordenados = sortTermLabels(['Septiembre de 2054', 'Enero de 2052', 'Abril de 2053']);
assert.deepEqual(ordenados, ['Enero de 2052', 'Abril de 2053', 'Septiembre de 2054'], 'orden cronológico, no alfabético');

// El término de Enero de 2054, que el portal publica con sus propios números.
const enero2054 = terms.find((t) => t.term === 'Enero de 2054');
assert.equal(enero2054.unitsTowardGpa, 20, 'los 20 créditos que dice el portal');
assert.equal(enero2054.gradePoints, 64, 'los 64 puntos que dice el portal');
assert.ok(Math.abs(enero2054.gpa - 3.2) < 0.001, 'índice del término 3.200');

// Un término donde todo está en curso no tiene índice — no tiene índice 0.
const enCursoTerm = terms.find((t) => t.term === 'Septiembre de 2054');
assert.equal(enCursoTerm.gpa, null, 'un término sin notas no tiene índice');
assert.equal(enCursoTerm.unitsInProgress, 4, 'pero sí créditos en curso');
assert.equal(formatGpa(null), '—', 'y se muestra como "sin dato", no como 0.000');

// ── Los totales del portal: leídos por etiqueta, no por índice ──────────────
await page.setContent(await readFile('fixtures/recon-grades-past.html', 'utf8'));
const statsPast = parseGradeStats(await page.evaluate(extractGradeStats));
assert.equal(statsPast.termLabel, 'Enero de 2054');
assert.equal(statsPast.cumulative.unitsTowardGpa, 139);
assert.equal(statsPast.cumulative.gradePoints, 400);
assert.equal(statsPast.cumulative.unitsPassed, 127);
assert.equal(statsPast.cumulative.gpa, 2.9);
assert.equal(statsPast.term.unitsTowardGpa, 20, 'la columna del término es otra que la acumulada');
assert.equal(statsPast.term.gpa, 3.2);

// La misma tabla en el término en curso: acá SÍ existe la fila "In Progress",
// así que todas las de abajo se corren un lugar. Leer por índice fijo daría
// el número de la fila vecina — este es el caso que lo demuestra.
await page.setContent(await readFile('fixtures/recon-grades-landing.html', 'utf8'));
const statsNow = parseGradeStats(await page.evaluate(extractGradeStats));
assert.equal(statsNow.termLabel, 'Septiembre de 2054');
assert.equal(statsNow.cumulative.unitsInProgress, 19, 'la fila que corre a las demás');
assert.equal(statsNow.cumulative.gpa, 2.9, 'y aun así el índice se lee bien');
assert.equal(statsNow.cumulative.gradePoints, 400);

// El acumulado que publica el portal es el de HOY, el mismo en la página de
// cualquier término: el índice histórico no se puede scrapear término a
// término, se calcula. Por eso existe termSummaries.
assert.equal(
  statsPast.cumulative.gpa,
  statsNow.cumulative.gpa,
  'el acumulado del portal no cambia según el término que mires'
);

// ── Redondea, no trunca (y esto es evidencia, no supuesto) ──────────────────
// Dos casos lo distinguen: el acumulado (400/139 = 2.8777, que el portal
// publica 2.900 y truncar daría 2.800) y el término de Enero de 2053.
await page.setContent(await readFile('fixtures/recon-grades-enero2025.html', 'utf8'));
const enero2025Portal = parseGradeStats(await page.evaluate(extractGradeStats));
assert.equal(enero2025Portal.termLabel, 'Enero de 2053');
assert.equal(enero2025Portal.term.gradePoints, 37);
assert.equal(enero2025Portal.term.unitsTowardGpa, 15);
assert.equal(enero2025Portal.term.gpa, 2.5, 'el portal publica 2.500 para 37/15 = 2.4667');
assert.equal(formatGpa(37 / 15), '2.500', 'redondea: truncar daría 2.400 y contradiría al portal');
assert.equal(formatGpa(summary.gpa), '2.900', 'y el acumulado: truncar daría 2.800');

// Y nuestro cálculo del término da lo mismo que el portal, hasta el redondeo.
const enero2025 = terms.find((t) => t.term === 'Enero de 2053');
assert.equal(enero2025.gradePoints, 37, 'los 37 puntos que dice el portal');
assert.equal(enero2025.unitsTowardGpa, 15, 'los 15 créditos que dice el portal');
assert.equal(enero2025.unitsPassed, 11, 'y los 11 aprobados');
assert.equal(formatGpa(enero2025.gpa), '2.500', 'y el mismo índice publicado');

// ── El contraste que protege al what-if ─────────────────────────────────────
assert.deepEqual(checkAgainstPortal(summary, statsPast.cumulative), [], 'lo calculado cuadra con lo que publica el portal');

// Si la universidad cambiara una regla, el contraste tiene que gritar.
const conEscalaRota = { ...summary, gradePoints: 500, gpa: 3.5 };
const gritos = checkAgainstPortal(conEscalaRota, statsPast.cumulative);
assert.ok(gritos.length >= 2, 'un índice que no cuadra se reporta, no se muestra');
assert.ok(gritos.some((m) => m.includes('gradePoints')), 'y dice qué no cuadra');

// Entre ciclos, View My Grades pide elegir uno antes de mostrar los totales. El
// primero de la lista todavía no tiene notas: se elige el último que sí.
await page.setContent(await readFile('fixtures/micampus-grades-ciclos.html', 'utf8'));
const choices = await page.evaluate(extractTermChoices);
assert.deepEqual(choices.map((choice) => choice.term), ['Enero de 2054', 'Septiembre de 2053', 'Abril de 2053']);
const taken = [
  { term: 'Enero de 2054', grade: null },
  { term: 'Abril de 2053', grade: 'A' },
  { term: 'Septiembre de 2053', grade: 'B' },
];
const choice = latestGradedChoice(choices, taken);
assert.equal(choice.term, 'Septiembre de 2053', 'el último ciclo con notas, no el que empieza');
assert.equal(await page.locator(`[id="${choice.radio}"]`).count(), 1, 'y su botón existe tal cual en la página');
assert.equal(latestGradedChoice(choices, [{ term: 'Enero de 2054', grade: null }]), null, 'sin notas no se elige nada');

await browser.close();
console.log(`✓ notas: ${courses.length} materias, ${terms.length} términos (${JSON.stringify(estados)})`);
console.log(
  `✓ el índice calculado reproduce al portal: ${summary.gradePoints}/${summary.unitsTowardGpa} = ${formatGpa(summary.gpa)}`
);

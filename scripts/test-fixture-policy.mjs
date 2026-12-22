import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { publicFindings, forbiddenMarkersFrom } from './audit-public.mjs';

const manifest = JSON.parse(await readFile('fixtures/manifest.json', 'utf8'));
// HTML de PeopleSoft y JSON de los Web Services de la PVA: dos formas, una
// sola política.
const fixtureFiles = (await readdir('fixtures'))
  .filter((file) => file.endsWith('.html') || file.endsWith('.json'))
  .filter((file) => file !== 'manifest.json')
  .sort();
const reviewedFiles = Object.keys(manifest.fixtures).sort();

assert.equal(manifest.version, 1, 'la política de fixtures tiene una versión conocida');
assert.deepEqual(reviewedFiles, fixtureFiles, 'cada fixture está revisado y no hay entradas obsoletas');

for (const file of fixtureFiles) {
  const description = manifest.fixtures[file];
  assert.ok(description.length >= 24, `${file} documenta el caso de parser que justifica conservarlo`);
  const size = (await stat(`fixtures/${file}`)).size;
  assert.ok(size <= 300 * 1024, `${file} no supera el presupuesto de 300 KiB`);
}

console.log(`✓ política de fixtures: ${fixtureFiles.length} fixtures revisados y dentro de presupuesto`);

// ── Las reglas de npm run audit:public, una por una ─────────────────────────
// Cada regla tiene un caso que pasa y uno que falla. Los valores son
// inventados; el hallazgo nunca debe repetirlos.
const markers = forbiddenMarkersFrom(await readFile('fixtures/manifest.json', 'utf8'));
assert.ok(markers.length >= 5, 'el manifiesto declara marcadores prohibidos');
for (const file of fixtureFiles) {
  const text = await readFile(`fixtures/${file}`, 'utf8');
  assert.deepEqual(publicFindings(`fixtures/${file}`, text, { markers }), [], `${file} pasa la auditoría pública`);
}

const fixture = 'fixtures/caso.html';
// Los casos sucios de correo y cookie se arman al correr: escritos literales,
// la propia auditoría marcaría este archivo.
const at = (user, domain) => [user, domain].join('@');
const cookie = (name, value) => `${name}=${value}`;
// Un docente que no sigue la convención, igual de inventado.
const outsider = 'Persona Inventada';
const cases = [
  {
    rule: 'docente en un script',
    file: 'scripts/test-cualquiera.mjs',
    pass: [
      "{ instructor: 'Docente Prueba Uno' } { instr: 'D. Dieciséis' } { \"instructor\": \"D. 7\" }",
      "{ instructor: null } { instructor: '' } { instructor: 'TBA' } { instructor: vacio }",
      "assert.equal(fila.instructor, 'Docente Prueba Dos', 'el mensaje no se mira');",
      "(10, 1, '1930', '4001', '101', 'LEC', 'D. Uno', '[]')",
    ].join('\n'),
    fail: [
      `{ instructor: '${outsider}' }`,
      `{ "instructor": "${outsider}" }`,
      `{ instr: '${outsider}' }`,
      `{ instructor: 'D. ${outsider}' }`,
      `assert.equal(fila.instructor, '${outsider}');`,
      `(10, 1, '1930', '4001', '101', 'LEC', '${outsider}', '[]')`,
    ],
    finding: 'docente fuera de la convención',
  },
  {
    rule: 'docente en un fixture',
    file: fixture,
    pass: '<span id="MTG_INSTR$0">Docente Prueba Uno</span><span id="DERIVED_REGFRM1_SSR_INSTR_LONG$1">&nbsp;</span><span id="PAPAGEINSTRUCTIONS">Selecciona una clase</span>',
    fail: [
      `<span id="MTG_INSTR$0">${outsider}</span>`,
      `<span class="PSLONGEDITBOX" id="DERIVED_REGFRM1_SSR_INSTR_LONG$162$$0">${outsider}</span>`,
    ],
    finding: 'docente fuera de la convención',
  },
  {
    rule: 'correo institucional',
    file: 'src/cualquiera.js',
    pass: 'escribe a soporte@example.com o a usuario.pucmm',
    fail: [at('ana.prueba', 'pucmm.edu.do'), at('ana.prueba', 'ce.pucmm.edu.do')],
    finding: 'correo institucional',
  },
  {
    rule: 'valor de cookie',
    file: 'src/cualquiera.js',
    pass: "const nombre = 'PS_TOKEN'; const prueba = 'Cookie: PS_TOKEN=xyz'; // MoodleSession",
    fail: [
      `Cookie: ${cookie('PS_TOKEN', 'Q'.repeat(24))}`,
      cookie('PS_LOGINLIST', `https%3A%2F%2Fejemplo.invalid%2F${'c'.repeat(8)}`),
      JSON.stringify({ name: 'MoodleSession', value: 'x'.repeat(24) }),
    ],
    finding: 'valor de cookie',
  },
  {
    rule: 'token hex de 32',
    file: fixture,
    pass: '<span>0123456789abcdef0123456789abcde</span><span>0123456789abcdef0123456789abcdef0</span>',
    fail: ['<input name="sesskey2" value="0123456789abcdef0123456789abcdef">'],
    finding: 'token hex',
  },
  {
    rule: 'matrícula de 8 dígitos',
    file: fixture,
    pass: 'DTSTART:20261201T130000 DTSTART;VALUE=DATE:20261201 Build: 20260608 clase 5227 total 1234567890',
    fail: ['<td>10999999</td>', '<td>20999999</td>', 'id=20201399'],
    finding: 'matrícula',
  },
  {
    rule: 'marcador del manifiesto',
    file: fixture,
    pass: '<p>sin marcadores</p>',
    fail: markers.map((marker) => `<p>${marker.toUpperCase()}x</p>`),
    finding: 'marcador prohibido',
  },
];

for (const { rule, file, pass, fail, finding } of cases) {
  assert.deepEqual(publicFindings(file, pass, { markers }), [], `${rule}: el caso limpio pasa`);
  for (const text of fail) {
    const found = publicFindings(file, text, { markers });
    assert.ok(found.some((f) => f.includes(finding)), `${rule}: el caso sucio falla`);
    for (const f of found) assert.ok(!text.includes(f) && !f.includes(text), `${rule}: el hallazgo no repite el valor`);
  }
}

// La regla de docentes mira datos de prueba, no el código que los lee.
assert.deepEqual(publicFindings('src/cualquiera.js', `{ instructor: '${outsider}' }`, { markers }), []);
// Y la auditoría de historia la apaga: los commits viejos no se reescriben.
assert.deepEqual(publicFindings('scripts/viejo.mjs', `{ instructor: '${outsider}' }`, { markers, instructors: false }), []);
// Las reglas de fixture no se aplican fuera de fixtures/: una matrícula de
// ejemplo en un test o un hash en el código no son un fixture.
assert.deepEqual(publicFindings('src/cualquiera.js', '10999999 0123456789abcdef0123456789abcdef', { markers }), []);
// Y un manifiesto viejo, sin la clave, no rompe la auditoría de historia.
assert.deepEqual(forbiddenMarkersFrom('{"version":1}'), []);
assert.deepEqual(forbiddenMarkersFrom(null), []);

console.log(`✓ auditoría pública: ${cases.length} reglas, cada una con un caso que pasa y uno que falla`);

// Corre el parser de Mi Horario (View My Classes, Fluid) contra el HTML real
// volcado por el recon (fixtures/, sin datos personales) y luego la capa de
// escritura contra una DB desechable. Nada de esto toca el portal.
import { chromium } from 'playwright';
import { browserLaunchOptions } from '../src/browser.js';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-test-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');

const { extractSchedule, toSchedule, saveSchedule, readSchedule, pickTermRow, codeForLabel, scheduleSyncDetail } =
  await import('../src/peoplesoft/mySchedule.js');

// Sintético, con los ids de View My Classes que lee extractSchedule. Vive acá y
// no en fixtures/ porque es un fragmento de 3 materias inventadas, no un volcado.
const DIGIT_PREFIX_HTML = `<!DOCTYPE html><html><body>
<span id="TERM_VAL_TBL_DESCR">Enero de 2027</span>
<div id="win0divSSR_SBJCT_LVL1_row$0">
  <a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$0">ICC     ICC303   Program. Paralela y Concurr</a>
  <span id="DERIVED_SSR_FL_SSR_DRV_STAT$392$$0">Enrolled</span>
  <span id="STDNT_ENRL_SSV1_UNT_TAKEN$0">4.00</span>
  <a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0">Lecture - 5822</a>
  <span id="DERIVED_SSR_FL_SSR_ST_END_DT1$0">09/01/2026 - 12/07/2026</span>
  <span id="DERIVED_SSR_FL_SSR_DAYS1$0">Days: Monday</span>
  <span id="DERIVED_SSR_FL_SSR_DAYSTIMES1$0">Times: 10:00AM to 1:00PM</span>
  <span id="DERIVED_SSR_FL_SSR_DRV_ROOM1$0">Aulas 1 Salón 10</span>
</div>
<div id="win0divSSR_SBJCT_LVL1_row$1">
  <a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$1">ICC     1ICC472   Anteproyecto de Grado ICC</a>
  <span id="DERIVED_SSR_FL_SSR_DRV_STAT$392$$1">Enrolled</span>
  <span id="STDNT_ENRL_SSV1_UNT_TAKEN$1">2.00</span>
  <a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$1">Practice - 6485</a>
  <span id="DERIVED_SSR_FL_SSR_ST_END_DT1$1">09/01/2026 - 12/07/2026</span>
  <span id="DERIVED_SSR_FL_SSR_DAYS1$1">Days: Saturday</span>
  <span id="DERIVED_SSR_FL_SSR_DAYSTIMES1$1">Times: 8:00AM to 2:00PM</span>
  <span id="DERIVED_SSR_FL_SSR_DRV_ROOM1$1"></span>
</div>
<div id="win0divSSR_SBJCT_LVL1_row$2">
  <a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$2">Materia sin código</a>
  <span id="DERIVED_SSR_FL_SSR_DRV_STAT$392$$2">Enrolled</span>
  <a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$2">Lecture - 7001</a>
</div>
</body></html>`;

const browser = await chromium.launch(await browserLaunchOptions());
const page = await browser.newPage();

try {
  await page.setContent(await readFile('fixtures/recon-my-classes-view.html', 'utf8'));
  const raw = await page.evaluate(extractSchedule);

  // ── Parser (extracción cruda) ──────────────────────────────────────────────
  // View My Classes no expone el STRM: la identidad del ciclo es su etiqueta.
  assert.equal(raw.termLabel, 'Abril de 2054', 'la etiqueta sale de TERM_VAL_TBL_DESCR');
  // Seis contenedores de materia en el fixture: 4 inscritas + 2 dadas de baja.
  assert.equal(raw.courses.length, 6, 'la pantalla trae inscritas y dadas de baja mezcladas');
  assert.deepEqual(
    raw.courses.map((c) => c.status),
    ['Enrolled', 'Enrolled', 'Enrolled', 'Enrolled', 'Dropped', 'Dropped'],
    'el estado viene por materia (DRV_STAT)'
  );
  assert.deepEqual(raw.skipped, [], 'el fixture real no tiene cabeceras ilegibles');
  const ile = raw.courses[3];
  assert.equal(ile.subject, 'ILE');
  assert.equal(ile.catalogToken, 'ILE498', 'el browser devuelve el código crudo; canonizar es cosa de toSchedule');
  assert.equal(ile.units, '4.00');
  assert.equal(ile.sections[0].componentClass, 'Lecture - 3307', 'componente + class number juntos');
  assert.equal(ile.sections[0].days, 'Days: Tuesday Thursday');
  assert.equal(ile.sections[0].times, 'Times: 10:00AM to 12:00PM');

  console.log('✓ fixtures/recon-my-classes-view.html (extracción)');

  // ── toSchedule: descarta bajas, agrupa, normaliza ──────────────────────────
  const schedule = toSchedule(raw, { term: 'Abril de 2054' });
  assert.equal(schedule.term, 'Abril de 2054', 'sin STRM conocido, el término se keyea por etiqueta');
  assert.equal(schedule.courses.length, 4, 'las 2 materias dadas de baja no entran al horario');
  assert.ok(
    !schedule.courses.some((c) => c.status === 'dropped'),
    'ninguna materia dada de baja sobrevive'
  );

  const icc303 = schedule.courses.find((c) => c.courseCode === 'ICC-303');
  assert.equal(icc303.status, 'enrolled', 'la ICC-303 inscrita (no la dada de baja) es la que queda');
  assert.equal(icc303.units, 4);
  // Dos class numbers → dos secciones (LEC + PRA), cada una con su reunión.
  assert.deepEqual(
    icc303.sections.map((s) => s.classNbr),
    ['5822', '5823']
  );
  assert.deepEqual(
    icc303.sections.map((s) => s.component),
    ['LEC', 'PRA'],
    'el componente se normaliza al código del catálogo'
  );
  assert.deepEqual(icc303.sections[0].meetings, [
    { days: ['Mo'], start: '10:00', end: '13:00', room: 'TE Lab. Informática II' },
  ]);
  assert.equal(icc303.sections[0].startDate, '2054-04-29');
  assert.equal(icc303.sections[0].endDate, '2054-08-04', 'las fechas sobreviven para el ICS');

  // "To be Announced" → aula null (una materia sin aula asignada).
  const icc371 = schedule.courses.find((c) => c.courseCode === 'ICC-371');
  assert.equal(icc371.sections[0].meetings[0].room, null, 'aula "To be Announced" se guarda como null');

  const ileCourse = schedule.courses.find((c) => c.subject === 'ILE');
  assert.equal(ileCourse.courseCode, 'ILE-498', 'el subject se quita del catalog_nbr ("ILE498" → ILE-498)');
  assert.equal(ileCourse.catalogNbr, '498');
  assert.deepEqual(schedule.skipped, [], 'nada omitido en el fixture real');
  assert.equal(scheduleSyncDetail(schedule), '4 materia(s)', 'sin omitidas, el detalle de siempre');

  console.log('✓ toSchedule (descarta bajas, agrupa por class number, normaliza)');

  // ── Código con dígito de delante ("1ICC472") ───────────────────────────────
  // PUCMM pinta "ICC     1ICC472   Anteproyecto de Grado ICC". La regex vieja
  // exigía que el número siguiera al subject y la materia (inscrita de verdad)
  // desaparecía del horario sin aviso. DOM sintético mínimo con los mismos ids
  // que View My Classes: una materia normal, la del dígito (PRA, sábado, sin
  // aula) y una cabecera ilegible que tiene que quedar registrada, no perdida.
  await page.setContent(DIGIT_PREFIX_HTML);
  const rawDigit = await page.evaluate(extractSchedule);
  assert.deepEqual(rawDigit.skipped, ['Materia sin código'], 'la cabecera ilegible se junta, no se pierde');
  const digit = toSchedule(rawDigit, { term: '1940' });
  assert.deepEqual(
    digit.courses.map((c) => c.courseCode),
    ['ICC-303', 'ICC-1ICC472'],
    'ICC303 sigue siendo ICC-303 y 1ICC472 es ICC-1ICC472, como en el catálogo'
  );
  const ante = digit.courses.find((c) => c.courseCode === 'ICC-1ICC472');
  assert.equal(ante.subject, 'ICC');
  assert.equal(ante.catalogNbr, '1ICC472', 'con dígito de delante el código va entero (courseCode.ts)');
  assert.equal(ante.title, 'Anteproyecto de Grado ICC');
  assert.equal(ante.sections.length, 1);
  assert.equal(ante.sections[0].classNbr, '6485');
  assert.equal(ante.sections[0].component, 'PRA');
  assert.deepEqual(
    ante.sections[0].meetings,
    [{ days: ['Sa'], start: '08:00', end: '14:00', room: null }],
    'sábado 08:00-14:00 con aula vacía → room null'
  );
  assert.equal(
    scheduleSyncDetail(digit),
    '2 materia(s), 1 omitida(s): Materia sin código',
    'el sync_log nombra lo que no se pudo leer'
  );
  // El contrato de escritura acepta el código con dígito.
  assert.equal(saveSchedule(3, digit), 2);
  assert.ok(readSchedule(3, '1940').courses.some((c) => c.code === 'ICC-1ICC472'));

  console.log('✓ código con dígito de delante (1ICC472 → ICC-1ICC472) y cabeceras omitidas');

  // ── Capa de escritura ──────────────────────────────────────────────────────
  assert.equal(saveSchedule(1, schedule), 7, 'guarda las 7 secciones de las 4 materias inscritas');

  // Keyeado por etiqueta: la tabla `terms` conoce el ciclo por su etiqueta y su
  // ventana, con STRM null (View My Classes no lo da).
  const { readTerms } = await import('../src/terms.js');
  const abril = readTerms(new Date(2054, 6, 17)).terms.find((t) => t.label === 'Abril de 2054');
  assert.ok(abril, 'el ciclo quedó en la tabla terms por su etiqueta');
  assert.equal(abril.code, null, 'sin STRM conocido, code queda null (no se inventa)');
  assert.equal(abril.startDate, '2054-04-29', 'la ventana sale de las fechas de las secciones');
  assert.equal(abril.hasSchedule, true, 'hasSchedule reconoce inscripciones keyeadas por etiqueta');
  assert.equal(abril.isCurrent, true, 'el 17 de julio de 2054, Abril es el ciclo en curso');

  const read = readSchedule(1, 'Abril de 2054');
  assert.equal(read.courses.length, 4);
  const rIcc303 = read.courses.find((c) => c.code === 'ICC-303');
  assert.equal(rIcc303.units, 4);
  assert.equal(rIcc303.status, 'enrolled');
  assert.equal(rIcc303.sections.length, 2);
  assert.deepEqual(rIcc303.sections[0].meetings, [
    { days: ['Mo'], start: '10:00', end: '13:00', room: 'TE Lab. Informática II' },
  ]);

  // codeForLabel: ahora que existe un STRM para otra etiqueta, se resuelve.
  saveSchedule(2, {
    term: '1930',
    termLabel: 'Septiembre de 2026',
    courses: [
      {
        courseCode: 'ICC-233',
        subject: 'ICC',
        catalogNbr: '233',
        title: 'Seguridad',
        status: 'enrolled',
        units: 4,
        grading: null,
        grade: null,
        sections: [{ classNbr: '9001', section: null, component: 'LEC', instructor: null, meetings: [], startDate: '2026-09-01', endDate: '2026-12-07' }],
      },
    ],
  });
  assert.equal(codeForLabel('Septiembre de 2026'), '1930', 'codeForLabel resuelve el STRM que otra fuente aportó');
  assert.equal(codeForLabel('Abril de 2054'), null, 'sin STRM conocido, codeForLabel devuelve null');

  // Re-sync no duplica.
  saveSchedule(1, schedule);
  assert.equal(readSchedule(1, 'Abril de 2054').courses.length, 4, 're-sync no duplica');

  // Una baja (materia que desaparece del portal) desaparece del horario.
  saveSchedule(1, { term: 'Abril de 2054', termLabel: 'Abril de 2054', courses: [] });
  assert.equal(readSchedule(1, 'Abril de 2054').courses.length, 0, 'una baja desaparece del horario');

  console.log('✓ capa de escritura del horario (etiqueta, STRM opcional, baja, re-sync)');

  // ── Selección de término (grilla de ciclos) ────────────────────────────────
  const rows = [
    { id: 'SSR_ENTRMCUR_VW_TERM_DESCR30$0', label: 'Abril de 2026' },
    { id: 'SSR_ENTRMCUR_VW_TERM_DESCR30$1', label: 'Septiembre de 2026' },
  ];
  assert.equal(pickTermRow(rows, 'Septiembre de 2026').id, 'SSR_ENTRMCUR_VW_TERM_DESCR30$1', 'matchea por etiqueta');
  assert.equal(pickTermRow(rows, null).id, 'SSR_ENTRMCUR_VW_TERM_DESCR30$0', 'sin pedido, el primero (el actual)');
  assert.equal(pickTermRow([], null), null, 'lista vacía sin pedido: nada que elegir');
  assert.throws(
    () => pickTermRow(rows, 'Enero de 2025'),
    /no está disponible/,
    'un ciclo ausente (pasado) es error, no un silencioso ciclo ajeno'
  );
  console.log('✓ selección de término (pickTermRow: etiqueta, default, ausente)');

  console.log('\nMi Horario OK contra HTML real (View My Classes).');
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

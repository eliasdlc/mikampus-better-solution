// How Inscripción says things (web/src/panel/inscripcion/copy.ts): why a course
// is there, its hours, its seats today and yesterday, the short name in the
// week, the week in words for a screen reader and its one-line summary.
import assert from 'node:assert/strict';

const { listEs, whyLine, meetingsLine, seatsLine, shortName, weekSummary, weekText, weekHours, fastestDrop, visorOf, readWhen, planState, openTitle, weekDays, sentence, keepHour, orderChoices, laterLine, waitLine } = await import(
  '../web/src/panel/inscripcion/copy.ts'
);

assert.equal(listEs([]), '');
assert.equal(listEs(['A']), 'A');
assert.equal(listEs(['A', 'B']), 'A y B');
assert.equal(listEs(['A', 'B', 'C']), 'A, B y C');

// ── Why ─────────────────────────────────────────────────────────────────────
assert.equal(
  whyLine({
    whyKnown: true,
    opens: ['Calidad de software', 'Práctica profesional', 'Trabajo de grado'],
    asks: [{ code: 'X', title: 'Ingeniería de software I', status: 'en_curso' }],
  }),
  'Abre Calidad de software, Práctica profesional y Trabajo de grado. Pide Ingeniería de software I: la llevas ahora.'
);
assert.equal(whyLine({ whyKnown: true, opens: [], asks: [] }), 'No abre otra: puede esperar. No pide ninguna.');
assert.equal(
  whyLine({ whyKnown: true, opens: ['Trabajo de grado'], asks: [{ code: 'X', title: 'Ingeniería de requisitos', status: 'aprobada' }] }),
  'Abre Trabajo de grado. Pide Ingeniería de requisitos: aprobada.'
);
assert.equal(
  whyLine({ whyKnown: true, opens: [], asks: [{ code: 'X', title: 'Redes II', status: 'falta' }] }),
  'No abre otra: puede esperar. Pide Redes II: todavía no la tienes.'
);
assert.equal(whyLine({ whyKnown: false, opens: [], asks: [] }), 'Tu pénsum no me dice qué abre ni qué pide.', 'unknown is said as unknown');

// ── Hours ───────────────────────────────────────────────────────────────────
assert.equal(meetingsLine([{ days: ['Mo', 'We'], start: '08:00', end: '10:00' }]), 'lun y mié, 8:00 a 10:00 a. m.');
assert.equal(meetingsLine([{ days: ['Mo', 'We'], start: '10:00', end: '12:00' }]), 'lun y mié, 10:00 a. m. a 12:00 p. m.');
assert.equal(
  meetingsLine([
    { days: ['Tu'], start: '14:00', end: '16:00' },
    { days: ['Fr'], start: '09:00', end: '12:00' },
  ]),
  'mar, 2:00 a 4:00 p. m.; vie, 9:00 a. m. a 12:00 p. m.'
);
assert.equal(meetingsLine([]), 'sin horario publicado');
assert.equal(meetingsLine([{ days: ['Mo'], start: null, end: null }]), 'sin horario publicado');

// ── Seats: today's figure, yesterday after it ───────────────────────────────
const reading = (open, capacity = 30) => ({ open, capacity, full: open === 0, at: '2027-01-19T17:48:00.000Z' });
assert.deepEqual(seatsLine({ latest: reading(14), previous: reading(15) }), { figure: '14', rest: 'de 30 cupos; ayer 15' });
assert.deepEqual(seatsLine({ latest: reading(18, 35), previous: reading(18, 35) }), { figure: '18', rest: 'de 35 cupos; igual que ayer' });
assert.deepEqual(seatsLine({ latest: reading(8), previous: null }), { figure: '8', rest: 'de 30 cupos' });
assert.deepEqual(seatsLine({ latest: reading(0), previous: reading(2) }), { figure: null, rest: 'sin cupo; ayer 2' });
assert.deepEqual(seatsLine({ latest: null, previous: null }), { figure: null, rest: 'sin lectura de cupos' });
assert.deepEqual(seatsLine({ latest: { open: null, capacity: 30, full: null, at: 'x' }, previous: null }), { figure: null, rest: 'sin lectura de cupos' });

// ── Short names for a 12 px block ───────────────────────────────────────────
assert.equal(shortName('Redes II'), 'Redes II');
assert.equal(shortName('Ingeniería de software II'), 'Ing. soft. II');
assert.equal(shortName('Inteligencia artificial'), 'IA');
assert.equal(shortName('Gestión de proyectos'), 'Gestión');
assert.equal(shortName('Electiva profesional I'), 'Electiva I');
assert.equal(shortName('Ética'), 'Ética');

// ── The week ────────────────────────────────────────────────────────────────
const week = [
  { title: 'Ingeniería de software II', meetings: [{ days: ['Mo', 'We'], start: '08:00', end: '10:00' }] },
  { title: 'Redes II', meetings: [{ days: ['Tu', 'Th'], start: '08:00', end: '10:00' }] },
  { title: 'Inteligencia artificial', meetings: [{ days: ['Mo', 'We'], start: '10:00', end: '12:00' }] },
  { title: 'Gestión de proyectos', meetings: [{ days: ['Tu', 'Th'], start: '10:00', end: '12:00' }] },
  { title: 'Electiva profesional I', meetings: [{ days: ['Tu'], start: '14:00', end: '16:00' }, { days: ['Fr'], start: '09:00', end: '12:00' }] },
];
assert.equal(
  weekSummary(week),
  'Empiezas a las 8:00 a. m., el viernes a las 9:00 a. m. Lo más tarde que sales es a las 4:00 p. m., el martes.'
);
assert.equal(weekSummary([]), null);
assert.match(weekText(week), /^Lunes: Ingeniería de software II, 8:00 a 10:00 a\. m\.; Inteligencia artificial, 10:00 a\. m\. a 12:00 p\. m\.\n/);
assert.match(weekText(week), /\nViernes: Electiva profesional I, 9:00 a\. m\. a 12:00 p\. m\.$/);
assert.deepEqual(weekHours(week), { from: 8, to: 16 }, 'only the hours in use, on even hours');
assert.deepEqual(weekHours([{ title: 'x', meetings: [{ days: ['Tu'], start: '18:00', end: '20:00' }, { days: ['Mo'], start: '09:30', end: '10:15' }] }]), { from: 8, to: 20 });
assert.equal(weekHours([]), null);

// ── The course whose seats drop fastest, with the section that also fits ────
const point = (open) => ({ open, capacity: 30, full: open === 0, at: 'x' });
const choice = (section, open, extra = {}) => ({ id: Number(section), section, seats: { latest: point(open), previous: null }, current: false, clashWith: [], full: open === 0, choosable: open > 0, ...extra });
const drop = fastestDrop([
  { title: 'Ingeniería de software II', section: { seats: { latest: point(14), previous: point(15) } }, sections: [] },
  {
    title: 'Redes II',
    section: { seats: { latest: point(6), previous: point(9) } },
    sections: [choice('072', 6, { current: true }), choice('071', 14, { clashWith: ['Ingeniería de software II'] }), choice('073', 11), choice('074', 0)],
  },
]);
assert.equal(drop.title, 'Redes II');
assert.equal(drop.previous, 9);
assert.equal(drop.latest, 6);
assert.equal(drop.alternative, '073', 'the way out has seats and no clash');
assert.equal(fastestDrop([{ title: 'A', section: { seats: { latest: point(14), previous: point(15) } }, sections: [] }]), null, 'one seat is not a rush');
assert.equal(fastestDrop([{ title: 'A', section: null, sections: [] }]), null);

// ── The visor ───────────────────────────────────────────────────────────────
const cita = { startsAt: '2027-04-26', endsAt: '2027-04-30', precision: 'date', days: 97 };
assert.deepEqual(visorOf('far', cita, '2027-2'), { figure: '97 días', caption: 'para tu cita: lun 26 abr' });
assert.deepEqual(visorOf('far', { ...cita, days: 1 }, '2027-2').figure, '1 día');
assert.deepEqual(visorOf('far', null, '2027-2'), { figure: 'Sin cita', caption: 'MiCampus todavía no pone tu cita.' }, 'no appointment, never a date');
assert.deepEqual(visorOf('open', cita, '2027-2'), { figure: 'Abierta', caption: 'desde el lun 26 abr; cierra el vie 30 abr' });
assert.equal(visorOf('enrolled', cita, '2027-2').figure, 'Inscrita');
assert.equal(readWhen(null, new Date()), null);
assert.match(readWhen('2027-01-19 17:48:00', new Date('2027-01-19T18:00:00Z')), /^hoy, \d{1,2}:48 [ap]\. m\.$/);

// ── What the plan can claim ─────────────────────────────────────────────────
const placed = (full, practice = { needed: false, section: null }) => ({ title: 'A', section: { seats: { latest: full === null ? null : { full } } }, practice });
assert.equal(planState([placed(false)], 0), 'sin choques');
assert.equal(planState([placed(false)], 1), 'con un choque');
assert.equal(planState([placed(false)], 2), 'con 2 choques');
assert.equal(planState([placed(false), { title: 'B', section: null, practice: { needed: false, section: null } }], 0), 'una sin sección', 'no clash is claimed without the hours');
assert.equal(planState([placed(false, { needed: true, section: null })], 0), 'falta una práctica');
assert.equal(openTitle([placed(false), placed(false)]), 'Tus 2 materias siguen con cupo');
assert.equal(openTitle([placed(true), placed(false)]), 'Una de tus 2 materias se llenó');
assert.equal(openTitle([placed(true), placed(true)]), '2 de tus 2 materias se llenaron');
assert.equal(openTitle([placed(null), placed(false)]), 'Tu plan: 2 materias', 'without a reading the seats are not claimed');

assert.equal(listEs(['Redes II', 'Ingeniería de software II']), 'Redes II e Ingeniería de software II', '"y" becomes "e" before the sound i');
assert.equal(listEs(['A', 'Historia']), 'A e Historia');
assert.equal(listEs(['A', 'Hielo']), 'A y Hielo');
assert.equal(sentence('Leído hoy, 1:48 p. m.'), 'Leído hoy, 1:48 p. m.');
assert.equal(sentence('Sin horario'), 'Sin horario.');
assert.equal(keepHour('a las 9:00 a. m. y'), 'a las 9:00 a. m. y', 'an hour never breaks between lines');
assert.equal(
  fastestDrop([{ title: 'A', section: { seats: { latest: point(0), previous: point(9) } }, sections: [choice('073', 11)] }]),
  null,
  'a section already full is not "si se llena"'
);
// The current one first, then what fits, then what clashes, the full ones last.
assert.deepEqual(
  orderChoices([choice('071', 14, { clashWith: ['B'] }), choice('074', 0), choice('073', 11), choice('072', 6, { current: true })]).map((c) => c.section),
  ['072', '073', '071', '074']
);
// What changes at the end of the day with another section.
const evening = [{ days: ['Tu', 'Th'], start: '18:00', end: '20:00' }];
const morning = [{ days: ['Tu', 'Th'], start: '08:00', end: '10:00' }];
assert.equal(laterLine(week.filter((c) => c.title !== 'Redes II'), evening, morning), 'Martes y jueves sales a las 8:00 p. m.');
assert.equal(laterLine(week.filter((c) => c.title !== 'Redes II'), morning, evening), null, 'leaving earlier is not a warning');
assert.equal(waitLine({ waiting: 4 }), '4 personas en lista de espera.');
assert.equal(waitLine({ waiting: 1 }), 'Una persona en lista de espera.');
assert.equal(waitLine({ waiting: 0 }), null);
assert.equal(waitLine({ waiting: null }), null);

assert.deepEqual(weekDays(week),['Mo', 'Tu', 'We', 'Th', 'Fr']);
assert.deepEqual(weekDays([{ title: 'x', meetings: [{ days: ['Sa'], start: '08:00', end: '10:00' }] }]), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], 'a Saturday class is drawn');

console.log('panel inscripción copy: ok');

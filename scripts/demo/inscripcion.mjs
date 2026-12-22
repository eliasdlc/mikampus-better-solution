// The invented student's next term, 2027-2, for the captures of Inscripción
// (scripts/panel-shots.mjs). Five courses, 21 credits: the proposal of the
// round 4 mocks. Every name and code is invented (TST-nnn); nothing here is a
// real person, course or record.
//
// The pensum rules and the degree path come from src/shared/pensum/, where
// only real curricula live, so this file hands its own through the readers
// seam of src/panelEnrollment.js. Everything else is rows in the database.
//
// The mocks show four moments; the clock of the captures is fixed, so the
// moment is chosen with MIKAMPUS_DEMO_INSCRIPCION:
//   lejos      (default) 97 days to the appointment, no offer yet
//   guardada   the same, with the plan saved
//   armar      4 days to the appointment, sections and seats published
//   abierta    enrollment open since 8:00 a. m., the plan accepted
//
// From "abierta" the student can review, enroll and drop against MiCampus in
// memory (lib/micampus.mjs). These start in the same place and change what it
// answers:
//   entran         (what "abierta" does) the five enter
//   llena          Redes II fills while the student confirms; the rest enters
//   sin-respuesta  it takes the send and never answers; seconds later the schedule says
//   cambio         a class nobody reviewed got into the cart: it stops before sending
//   carrito        the cart already has something other than the plan
//   vencida        the review expires seconds after it opens
//   preparada      an agent left an enrollment prepared
// And these start after the send, for the captures:
//   parcial        after "llena"
//   incierta       after "sin-respuesta", with a schedule that cannot be read
//   atascada       the same after several readings failed: the student can close it
//   espera         Redes II went to the waiting list; the rest entered
//   lista          the five are in; also the page of Dar de baja
import express from 'express';
import { createPanelEnrollmentRouter } from '../../src/panelEnrollment.js';
import { confirmEnroll, createEnrollmentReviews, keepForStudent, makeEnrollReview, readReviews, reconcile, settled } from '../../src/enrollmentReview.js';
import { readMesa } from '../../src/mesa.js';
import { simulatedMiCampus } from './lib/micampus.mjs';

// The demo never names the real portal (scripts/test-enroll-guard.mjs). This
// closes it in this process too, for whatever else could reach for it
// (src/enrollments.js; scripts/test-panel-inscripcion-demo.mjs calls it).
process.env.MIKAMPUS_PORTAL_SEALED = '1';

const MOMENT = process.env.MIKAMPUS_DEMO_INSCRIPCION ?? 'lejos';
const AFTER = { parcial: 'llena', incierta: 'sin-respuesta', atascada: 'sin-respuesta', espera: 'espera', lista: 'entran' };
const SENDING = ['abierta', 'entran', 'llena', 'sin-respuesta', 'cambio', 'carrito', 'vencida', 'preparada', ...Object.keys(AFTER)];
const OPEN = SENDING.includes(MOMENT);
const REDES = '23010';

const course = (code, title, prereqs = [], units = 4) => [code, { code, title, prereqs, units }];
const RULES = {
  courses: Object.fromEntries([
    course('TST-150', 'Ingeniería de requisitos'),
    course('TST-201', 'Bases de datos II'),
    course('TST-203', 'Métodos numéricos'),
    course('TST-204', 'Redes I'),
    course('TST-205', 'Ingeniería de software I'),
    course('TST-300', 'Ingeniería de software II', ['TST-205']),
    course('TST-301', 'Redes II', ['TST-204']),
    course('TST-302', 'Inteligencia artificial', ['TST-203']),
    course('TST-303', 'Gestión de proyectos', ['TST-150']),
    course('TST-304', 'Electiva profesional I', [], 5),
    course('TST-310', 'Aprendizaje automático', ['TST-302']),
    course('TST-311', 'Auditoría de sistemas', ['TST-201']),
    course('TST-312', 'Calidad de software', ['TST-300']),
    course('TST-313', 'Práctica profesional', ['TST-300']),
    course('TST-314', 'Electiva profesional II', [], 5),
    course('TST-320', 'Trabajo de grado', ['TST-300', 'TST-303']),
    course('TST-321', 'Computación en la nube', ['TST-301']),
    course('TST-322', 'Emprendimiento'),
  ]),
};

const pathCourse = (code) => ({ code, title: RULES.courses[code].title, credits: RULES.courses[code].units, opens: { direct: [], chain: [] }, conditionalOn: [] });
const PATH = {
  available: true,
  terms: [
    { index: 1, label: '2027-2', credits: 21, courses: ['TST-300', 'TST-301', 'TST-302', 'TST-303', 'TST-304'].map(pathCourse) },
    { index: 2, label: '2027-3', credits: 21, courses: ['TST-310', 'TST-311', 'TST-312', 'TST-313', 'TST-314'].map(pathCourse) },
    { index: 3, label: '2028-1', credits: 14, courses: ['TST-320', 'TST-321', 'TST-322'].map(pathCourse) },
  ],
  inProgress: ['TST-201', 'TST-203', 'TST-204', 'TST-205'].map((code) => ({ code, title: RULES.courses[code].title })),
  unscheduled: [],
};

// [code, [section, meetings, [seats yesterday, seats today], capacity]]
const OFFER = {
  'TST-300': [['071', [{ days: ['Mo', 'We'], start: '08:00', end: '10:00' }], [15, 14], 30]],
  'TST-301': [
    ['072', [{ days: ['Tu', 'Th'], start: '08:00', end: '10:00' }], [9, 6], 30],
    ['073', [{ days: ['Tu', 'Th'], start: '18:00', end: '20:00' }], [12, 11], 30],
    ['071', [{ days: ['Mo', 'We'], start: '08:00', end: '10:00' }], [14, 14], 30],
    ['074', [{ days: ['Mo', 'We'], start: '14:00', end: '16:00' }], [0, 0], 30],
  ],
  'TST-302': [['071', [{ days: ['Mo', 'We'], start: '10:00', end: '12:00' }], [12, 11], 30]],
  'TST-303': [['073', [{ days: ['Tu', 'Th'], start: '10:00', end: '12:00' }], [18, 18], 35]],
  'TST-304': [['071', [{ days: ['Tu'], start: '14:00', end: '16:00' }, { days: ['Fr'], start: '09:00', end: '12:00' }], [11, 9], 25]],
};
const CHOSEN = { 'TST-300': '071', 'TST-301': '072', 'TST-302': '071', 'TST-303': '073', 'TST-304': '071' };

const sectionIds = new Map();
let seeded = null;

export function seed({ db, user }) {
  seeded = { db, user };
  db.prepare("INSERT OR IGNORE INTO terms (code, label, start_date, end_date) VALUES ('3020', '2027-2', '2027-05-17', '2027-08-28')").run();

  const ids = new Map();
  for (const rule of Object.values(RULES.courses)) {
    const found = db.prepare('SELECT id FROM courses WHERE code = ?').get(rule.code);
    const id =
      found?.id ??
      db.prepare("INSERT INTO courses (code, subject, catalog_nbr, title, credits) VALUES (?, 'TST', ?, ?, ?)").run(rule.code, rule.code.slice(4), rule.title, rule.units).lastInsertRowid;
    ids.set(rule.code, Number(id));
  }

  // The appointment: lun 26 abr far from it, 4 days ahead or open today in the other moments.
  const [startsAt, endsAt] =
    MOMENT === 'armar' ? ['2027-01-23', '2027-01-29'] : OPEN ? ['2027-01-19', '2027-01-22'] : ['2027-04-26', '2027-04-30'];
  db.prepare(
    "INSERT INTO enrollment_windows (term_code, session, starts_at, ends_at, precision, user_id, synced_at) VALUES ('3020', 'Regular Academic Session', ?, ?, 'date', ?, '2027-01-19 17:48:00')"
  ).run(startsAt, endsAt, user);
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, 'enrollmentWindows', 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(user);

  const published = MOMENT === 'armar' || OPEN;
  if (published) {
    for (const [code, sections] of Object.entries(OFFER)) {
      sections.forEach(([section, meetings, [yesterday, today], capacity], index) => {
        const id = db
          .prepare("INSERT INTO sections (course_id, term, class_nbr, section, component, meetings) VALUES (?, '3020', ?, ?, 'TEO', ?)")
          .run(ids.get(code), `2${code.slice(4)}${index}`, section, JSON.stringify(meetings)).lastInsertRowid;
        sectionIds.set(`${code}:${section}`, Number(id));
        const snap = db.prepare('INSERT INTO seats_snapshot (section_id, status, seats_open, seats_cap, wait_total, captured_at) VALUES (?, ?, ?, ?, ?, ?)');
        const status = (n) => (n > 0 ? 'open' : 'closed');
        snap.run(id, status(yesterday), yesterday, capacity, yesterday ? 0 : 4, '2027-01-18 17:48:00');
        snap.run(id, status(today), today, capacity, today ? 0 : 4, OPEN ? '2027-01-19 12:01:00' : '2027-01-19 17:48:00');
      });
    }
  }

  if (MOMENT === 'guardada' || OPEN) {
    const plan = db.prepare("INSERT INTO plans (user_id, term, name) VALUES (?, '3020', 'Mi ciclo')").run(user).lastInsertRowid;
    for (const code of Object.keys(CHOSEN)) {
      const section = published ? sectionIds.get(`${code}:${CHOSEN[code]}`) : null;
      db.prepare('INSERT INTO plan_items (plan_id, course_id, section_id, status) VALUES (?, ?, ?, ?)').run(plan, ids.get(code), section ?? null, section ? 'planned' : 'desired');
    }
  }
}

const READERS = {
  rules: () => RULES,
  path: () => PATH,
  recommend: () => ({
    recommendations: Object.entries(CHOSEN).map(([code, section]) => ({
      courseId: null,
      code,
      title: RULES.courses[code].title,
      credits: RULES.courses[code].units,
      section: { id: sectionIds.get(`${code}:${section}`) },
    })),
  }),
};

/** MiCampus in memory and the reviews over it, already past the send in some moments. */
function enrolling({ db, user, clock }) {
  // The clock of the demo stands still; a review has to be able to expire.
  const start = Date.now();
  const live = () => clock() + (Date.now() - start);
  const portal = simulatedMiCampus({
    db,
    term: { code: '3020', label: '2027-2' },
    mode: AFTER[MOMENT] ?? MOMENT,
    // Long enough to see each step in --serve, and nothing before a capture.
    delayMs: MOMENT in AFTER ? 0 : 900,
  });
  const plan = Object.entries(CHOSEN).map(([code, section]) => db.prepare('SELECT class_nbr FROM sections WHERE id = ?').get(sectionIds.get(`${code}:${section}`)).class_nbr);
  portal.state.cart = MOMENT === 'carrito' ? [plan[0], '23011'] : plan;
  const options = { portal, clock: live, reviewMs: MOMENT === 'vencida' ? 1_500 : undefined, settleMs: MOMENT in AFTER ? 0 : 5_000 };
  const reviews = createEnrollmentReviews(options);

  // Redes II fills between the review and the send, as in the mock.
  const { submit } = portal;
  portal.submit = (...args) => {
    if (['llena', 'espera'].includes(portal.state.mode) &&!portal.state.enrolled.size) portal.state.full.add(REDES);
    return submit(...args);
  };

  const sent = async () => {
    if (MOMENT === 'preparada') keepForStudent({ userId: user, kind: 'enroll', now: live() });
    if (!(MOMENT in AFTER)) return;
    portal.state.scheduleDown = ['incierta', 'atascada'].includes(MOMENT);
    const { review } = await makeEnrollReview(user, options);
    await confirmEnroll(user, review.id, options);
    await settled();
    if (MOMENT === 'atascada') while (!readReviews(user, live()).waiting.closable) await reconcile(user, options);
    if (MOMENT !== 'lista') return;
    // What the page of a drop reads.
    portal.state.full.add(REDES);
    await portal.readSeats(user, null, ['TST-301']);
    db.prepare("INSERT INTO class_drop_deadlines (user_id, term_code, class_nbr, delete_by, retain_by, penalty_from, updated_at) VALUES (?, '3020', ?, '2027-01-21', '2027-01-28', '2027-01-29', '2027-01-19 17:32:00')").run(user, REDES);
  };
  return { reviews, ready: sent() };
}

export function router({ clock }) {
  const api = express.Router();
  if (OPEN) {
    const { reviews, ready } = enrolling({ db: seeded.db, user: seeded.user, clock });
    api.use((req, res, next) => void ready.then(() => next(), next));
    api.use('/panel', reviews.router);
    api.post('/enroll', reviews.enroll);
    api.post('/my-schedule/drop', reviews.drop);
  } else {
    // Before enrollment opens there is nothing to send, and MiCampus is not there.
    const closed = () => {
      throw new Error('La inscripción no está abierta en este momento de la demo.');
    };
    const portal = Object.fromEntries(['readCart', 'readSeats', 'arrangeCart', 'submit', 'drop', 'readEnrolled'].map((name) => [name, closed]));
    api.use('/panel', createEnrollmentReviews({ portal, clock }).router);
  }
  api.use('/panel', createPanelEnrollmentRouter({ clock, readers: READERS }));
  // The sheet for Secretaría reads the mesa, as src/server.js serves it.
  api.get('/mesa', (req, res) => res.json(readMesa(req.userId, String(req.query.term), { now: new Date(clock()), planId: Number(req.query.plan) || null })));
  return api;
}

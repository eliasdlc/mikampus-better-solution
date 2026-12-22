// GET /api/panel/inscripcion and PUT /api/panel/inscripcion/plan over HTTP,
// against a disposable database with the invented student of the mocks
// (scripts/demo/base.mjs and inscripcion.mjs, the "armar" moment: sections
// published, 4 days to the appointment). Saving writes only mikampus's plan;
// an accepted plan never moves by itself when a section fills.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-inscripcion-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';
process.env.MIKAMPUS_DEMO_INSCRIPCION = 'armar';

const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const base = await import('./demo/base.mjs');
const demo = await import('./demo/inscripcion.mjs');

const USER = 1;
const now = Date.parse(`${base.NOW}:00-04:00`);
base.seed({ db, user: USER });
demo.seed({ db, user: USER });

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  // The guard and the session are covered by test-panel-api.
  req.userId = USER;
  next();
});
app.use('/api', demo.router({ clock: () => now }));
const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const url = (route) => `http://127.0.0.1:${server.address().port}/api/panel${route}`;
const get = async () => (await fetch(url('/inscripcion'))).json();
const put = async (body) => {
  const res = await fetch(url('/inscripcion/plan'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

try {
  const first = await get();
  assert.equal(first.phase, 'published');
  assert.equal(first.term.label, '2027-2');
  assert.equal(first.appointment.days, 4);
  assert.equal(first.appointment.precision, 'date', 'MiCampus publishes the day, not the hour');
  assert.equal(first.proposal.saved, false, 'a proposal, not yet a plan');
  assert.equal(first.proposal.courses.length, 5);
  assert.equal(first.proposal.credits, 21);
  assert.deepEqual(first.proposal.clashes, [], 'the proposal has no clashes');

  const ing = first.proposal.courses.find((c) => c.code === 'TST-300');
  assert.deepEqual(ing.opens, ['Calidad de software', 'Práctica profesional', 'Trabajo de grado']);
  assert.deepEqual(ing.asks, [{ code: 'TST-205', title: 'Ingeniería de software I', status: 'en_curso' }]);
  assert.equal(ing.section.section, '071');
  assert.equal(ing.section.seats.latest.open, 14);
  assert.equal(ing.section.seats.previous.open, 15, "yesterday's reading travels with today's");

  const redes = first.proposal.courses.find((c) => c.code === 'TST-301');
  const bySection = Object.fromEntries(redes.sections.map((s) => [s.section, s]));
  assert.deepEqual(bySection['071'].clashWith, ['Ingeniería de software II']);
  assert.equal(bySection['074'].choosable, false, 'a full section cannot be the choice');
  assert.equal(bySection['074'].seats.latest.waiting, 4, 'the waitlist of the reading');
  assert.equal(bySection['072'].current, true);
  assert.equal(redes.replacement, null);

  assert.equal(first.blockers.holds.known, true);
  assert.deepEqual(first.blockers.holds.items, []);
  assert.equal(first.blockers.debt.known, false, 'the account reading is switched off: unknown, not "nothing owed"');
  assert.deepEqual(
    first.blockers.toPass.map((c) => c.title).sort(),
    ['Ingeniería de software I', 'Métodos numéricos', 'Redes I']
  );
  assert.equal(first.estimate.available, false, 'no estimate without the charges of this term');

  assert.equal(first.options.lighter.drop.code, 'TST-304');
  assert.equal(first.options.lighter.credits, 16);
  // With the offer out, only what is offered can be added; the rest says why.
  assert.deepEqual(first.options.addable, []);
  assert.equal(first.options.blocked.find((c) => c.code === 'TST-322').reason, 'sin_oferta');
  assert.ok(first.options.blocked.some((c) => c.code === 'TST-312' && c.missing.includes('Ingeniería de software II')));

  // Accepting saves it in mikampus.
  const accepted = await put({ courses: first.proposal.courses.map((c) => ({ code: c.code, sectionId: c.sectionId })) });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.proposal.saved, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plan_items').get().n, 5);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cart_rows').get().n, 0, 'nothing goes to the MiCampus cart');

  // Redes II 072 fills: the plan stays, the page proposes 073 and waits.
  const s072 = redes.sectionId;
  db.prepare("INSERT INTO seats_snapshot (section_id, status, seats_open, seats_cap, captured_at) VALUES (?, 'closed', 0, 30, '2027-01-19 17:49:00')").run(s072);
  const after = await get();
  const redesAfter = after.proposal.courses.find((c) => c.code === 'TST-301');
  assert.equal(redesAfter.sectionId, s072, 'the accepted plan never moves by itself');
  assert.equal(redesAfter.replacement.section, '073');

  // Taking one out saves by itself; a repeated course is refused.
  const lighter = await put({ courses: after.proposal.courses.filter((c) => c.code !== 'TST-304').map((c) => ({ code: c.code, sectionId: c.sectionId })) });
  assert.equal(lighter.body.proposal.credits, 16);
  const twice = await put({ courses: [{ code: 'TST-300' }, { code: 'TST-300' }] });
  assert.equal(twice.status, 400);
  const bad = await put({ courses: [{ code: 'TST-300', sectionId: 'x' }] });
  assert.equal(bad.status, 400);
  // The section of another course is refused only when it is written: nothing of the plan is lost.
  const planned = () => db.prepare('SELECT course_id, section_id FROM plan_items ORDER BY course_id').all();
  const before = planned();
  const foreign = await put({ courses: [{ code: 'TST-300', sectionId: s072 }] });
  assert.equal(foreign.status, 400);
  assert.deepEqual(planned(), before, 'a refused save leaves the plan as it was');

  // A course with a practice: missing, it is said; chosen, its hours count in the
  // clashes and in the plan, and saving the same section keeps it.
  const courseId = db.prepare("SELECT id FROM courses WHERE code = 'TST-302'").get().id;
  const practice = Number(
    db
      .prepare("INSERT INTO sections (course_id, term, class_nbr, section, component, meetings) VALUES (?, '3020', '29999', 'P01', 'PRA', ?)")
      .run(courseId, JSON.stringify([{ days: ['Tu'], start: '08:00', end: '09:00' }])).lastInsertRowid
  );
  const iaOf = (body) => body.proposal.courses.find((c) => c.code === 'TST-302');
  const missing = await get();
  assert.deepEqual(iaOf(missing).practice, { needed: true, section: null }, 'a practice not chosen is said, never ignored');
  assert.ok(!iaOf(missing).sections.some((s) => s.id === practice), 'a practice is never offered as the section');
  assert.equal(missing.proposal.courses.find((c) => c.code === 'TST-300').practice.needed, false);
  db.prepare('UPDATE plan_items SET related_section_id = ? WHERE course_id = ?').run(practice, courseId);
  const withPractice = await get();
  assert.equal(iaOf(withPractice).practice.section.section, 'P01');
  assert.deepEqual(
    withPractice.proposal.clashes.map((c) => [...c.titles].sort()),
    [['Inteligencia artificial', 'Redes II']],
    'the hours of the practice count'
  );
  const kept = await put({ courses: withPractice.proposal.courses.map((c) => ({ code: c.code, sectionId: c.sectionId })) });
  assert.equal(iaOf(kept.body).practice.section.section, 'P01', 'saving the same section keeps its practice');

  console.log('panel inscripción api: ok');
} finally {
  server.close();
  server.closeAllConnections();
  await rm(dir, { recursive: true, force: true });
}

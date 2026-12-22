// "Esto cambia en MiCampus" over HTTP, against MiCampus in memory
// (scripts/demo/lib/micampus.mjs) and a disposable database: what a review
// allows, what it refuses, and what happens after a send. `clicks()` counts the
// sends that went out: almost every case here is about it staying the same.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-review-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';
process.env.MIKAMPUS_PORTAL_SEALED = '1';
process.env.MIKAMPUS_DEMO_INSCRIPCION = 'abierta';

const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const base = await import('./demo/base.mjs');
const demo = await import('./demo/inscripcion.mjs');
const { simulatedMiCampus } = await import('./demo/lib/micampus.mjs');
const { REVIEW_MS, createEnrollmentReviews, keepForStudent, recoverReviews, settled } = await import('../src/enrollmentReview.js');

const USER = 1;
const TERM = { code: '3020', label: '2027-2' };
const PLAN = ['23000', '23010', '23020', '23030', '23040'];
let now = Date.parse(`${base.NOW}:00-04:00`);
const clock = () => now;
base.seed({ db, user: USER });
demo.seed({ db, user: USER });

let portal;
let reviews;
let emitted;
/** A clean start: nothing reviewed, nothing enrolled, the cart as the plan. */
function fresh({ cart = PLAN, ...options } = {}) {
  now += 60 * 60_000;
  db.exec("DELETE FROM panel_enrollment_review; DELETE FROM enrollments WHERE term = '3020'; DELETE FROM action_log;");
  portal = simulatedMiCampus({ db, term: TERM, ...options });
  portal.state.cart = [...cart];
  emitted = [];
  reviews = createEnrollmentReviews({ portal, clock, emit: (event) => emitted.push(event), settleMs: 0 });
}
const count = (name) => portal.state.calls.filter(([call]) => call === name).length;
const clicks = () => count('click');
const states = () => db.prepare('SELECT state FROM panel_enrollment_review ORDER BY rowid').all().map((row) => row.state);
const log = () => db.prepare('SELECT action, detail, portal_response AS response, ok FROM action_log ORDER BY id').all();

const app = express();
app.use(express.json());
let asUser = USER;
app.use((req, res, next) => {
  req.userId = asUser;
  next();
});
app.use('/api/panel', (req, res, next) => reviews.router(req, res, next));
app.post('/api/enroll', (req, res) => reviews.enroll(req, res));
app.post('/api/my-schedule/drop', (req, res) => reviews.drop(req, res));
const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const call = async (method, route, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const REVISION = '/panel/inscripcion/revision';
const review = async (body = {}) => (await call('POST', REVISION, body)).body.review;
const enroll = (reviewId, more = {}) => call('POST', '/enroll', { reviewId, ...more });
const drop = (reviewId, confirmCode) => call('POST', '/my-schedule/drop', { reviewId, confirmCode });
const read = async () => (await call('GET', REVISION)).body;

try {
  // ── Without a valid review nothing goes out ──────────────────────────────
  fresh();
  for (const body of [undefined, {}, { reviewId: null }, { reviewId: 'no-existe' }, { reviewId: { id: 1 } }, { term: '3020', items: PLAN }]) {
    const refused = await call('POST', '/enroll', body);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'no_review');
  }
  assert.equal((await call('POST', '/my-schedule/drop', { term: '3020', courseCode: 'TST-301', confirmCode: 'TST-301' })).status, 409, 'the body of the old screens drops nothing');
  assert.deepEqual(portal.state.calls, [], 'MiCampus was not even read');

  // ── The review says the exact list ───────────────────────────────────────
  const first = await review();
  assert.equal(first.state, 'open');
  assert.equal(first.expiresInMs, REVIEW_MS);
  assert.deepEqual(first.items.map((item) => item.classNbr), PLAN);
  assert.equal(first.items[1].title, 'Redes II');
  assert.equal(first.items[1].section, '072');
  assert.equal(first.items[1].seats.open, 6);
  assert.equal(first.items.reduce((sum, item) => sum + item.credits, 0), 21);
  assert.equal(count('readSeats'), 1, 'the seats are read when the review is made');
  assert.equal(clicks(), 0);

  // Another student's, an expired one, and one whose stored list changed.
  asUser = 2;
  assert.equal((await enroll(first.id)).body.code, 'no_review');
  asUser = USER;
  now += REVIEW_MS;
  const expired = await enroll(first.id);
  assert.deepEqual([expired.status, expired.body.code], [409, 'expired']);
  const tampered = await review();
  const items = JSON.parse(db.prepare('SELECT items FROM panel_enrollment_review WHERE id = ?').get(tampered.id).items);
  db.prepare('UPDATE panel_enrollment_review SET items = ? WHERE id = ?').run(JSON.stringify(items.slice(1)), tampered.id);
  assert.equal((await enroll(tampered.id)).body.code, 'changed');
  assert.equal(count('submit'), 0, 'none of them reached MiCampus');

  // Only the last review counts.
  const old = await review();
  const good = await review();
  assert.equal((await enroll(old.id)).body.code, 'used');

  // ── All entered ──────────────────────────────────────────────────────────
  const done = await enroll(good.id, { items: ['23011'] });
  assert.equal(done.status, 200);
  assert.equal(done.body.review.state, 'done');
  assert.deepEqual(portal.state.calls.find(([name]) => name === 'submit')[1], PLAN, 'what the body adds is ignored');
  assert.ok(done.body.review.items.every((item) => item.outcome === 'in' && /^Success/.test(item.message)));
  await settled();
  assert.equal(clicks(), 1);
  assert.equal((await enroll(good.id)).body.code, 'used', 'one use');
  assert.equal(clicks(), 1);
  assert.equal(log().filter((row) => row.action === 'enroll' && row.ok === 1).length, 5, 'one line per class, with what MiCampus said');
  const after = await read();
  assert.equal(after.enrolled.credits, 21);
  assert.equal(after.finish.classesStart, '2027-05-17');
  assert.equal(after.finish.payment, null, 'no payment date is invented');
  assert.ok(after.review.checkedAt, 'the schedule was read after sending');
  assert.equal((await call('POST', REVISION)).body.code, 'empty', 'nothing left to send');

  // ── One was full: the rest is never sent again ───────────────────────────
  fresh({ mode: 'llena', full: ['23010'] });
  portal.state.full.clear(); // it fills after the review
  const partly = await review();
  portal.state.full.add('23010');
  const answered = (await enroll(partly.id)).body.review;
  assert.deepEqual(answered.items.map((item) => item.outcome), ['in', 'out', 'in', 'in', 'in']);
  assert.equal(answered.items[1].full, true);
  assert.match(answered.items[1].message, /23010 is full/, 'its own words');
  await settled();
  let page = await read();
  assert.equal(page.enrolled.credits, 17);
  assert.equal(page.alternatives['TST-301'].best.section, '073', 'the one with seats and no clash');
  assert.deepEqual(page.alternatives['TST-301'].sections.find((section) => section.section === '071').clashWith, ['Ingeniería de software II']);
  const other = page.alternatives['TST-301'].best.id;
  const swapped = await call('POST', `${REVISION}/carrito`, { swap: { code: 'TST-301', sectionId: other } });
  assert.deepEqual(swapped.body.review.items.map((item) => item.classNbr), ['23011'], 'its own review, with only the one that is missing');
  assert.equal(clicks(), 1, 'choosing another section enrolls nothing');
  assert.equal((await read()).review.id, partly.id, 'an open review does not hide what MiCampus answered');
  assert.equal((await call('POST', `${REVISION}/carrito`, { swap: { code: 'TST-300', sectionId: other } })).body.code, 'already_in');
  assert.equal((await enroll(swapped.body.review.id)).body.review.state, 'done');
  assert.deepEqual(portal.state.calls.filter(([name]) => name === 'submit').at(-1)[1], ['23011']);
  await settled();
  assert.equal((await read()).enrolled.credits, 21);
  db.prepare("UPDATE plan_items SET section_id = (SELECT id FROM sections WHERE class_nbr = '23010') WHERE course_id = (SELECT id FROM courses WHERE code = 'TST-301')").run();

  // A class that entered and is still in a review is refused at the send.
  fresh();
  const stale = await review();
  db.prepare("INSERT INTO enrollments (user_id, term, course_id, section_id, status) SELECT 1, '3020', course_id, id, 'enrolled' FROM sections WHERE class_nbr = '23020'").run();
  assert.equal((await enroll(stale.id)).body.code, 'already_in');
  assert.equal(count('submit'), 0);

  // ── The cart is not the plan ─────────────────────────────────────────────
  fresh({ cart: ['23000', '23011'] });
  const difference = (await call('POST', REVISION)).body;
  assert.equal(difference.review, null, 'no review of something the student did not choose');
  assert.deepEqual(difference.cart.missing.map((course) => course.code), ['TST-301', 'TST-302', 'TST-303', 'TST-304']);
  assert.deepEqual(difference.cart.extra.map((course) => course.classNbr), ['23011']);
  assert.deepEqual(states(), []);
  const asIs = await review({ asCart: true });
  assert.deepEqual(asIs.items.map((item) => item.classNbr), ['23000', '23011'], 'the cart as it is, when the student says so');
  const arranged = (await call('POST', `${REVISION}/carrito`)).body.review;
  assert.deepEqual(new Set(arranged.items.map((item) => item.classNbr)), new Set(PLAN));
  assert.equal(clicks(), 0);

  // ── The cart changed after the review: it stops before the click ─────────
  fresh({ mode: 'cambio' });
  const moved = await review();
  const stopped = await enroll(moved.id);
  assert.deepEqual([stopped.status, stopped.body.code], [409, 'stopped']);
  assert.match(stopped.body.error, /sobra TST TST301-073 \(23011\)/, 'the difference in words');
  assert.equal(clicks(), 0);
  assert.deepEqual(states(), ['stopped']);
  assert.equal(log().at(-1).ok, 0, 'the attempt is in the history');
  assert.equal((await read()).stopped.id, moved.id);
  assert.deepEqual((await call('POST', REVISION)).body.cart.extra.map((course) => course.classNbr), ['23011'], 'and the next review shows it');
  assert.equal((await call('POST', `${REVISION}/${moved.id}/vista`)).body.stopped, null);

  // A portal that fails before the click is a stop, not an unknown.
  fresh();
  portal.submit = async () => {
    throw new Error('MiCampus pide un pago antes de seguir');
  };
  assert.match((await enroll((await review()).id)).body.error, /pide un pago/);
  assert.deepEqual(states(), ['stopped']);

  // ── One send at a time ───────────────────────────────────────────────────
  fresh();
  const slow = await review();
  const submit = portal.submit;
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  portal.submit = async (...args) => {
    await gate;
    return submit(...args);
  };
  const taps = [enroll(slow.id), enroll(slow.id)];
  const refusedTap = await Promise.race(taps);
  assert.equal(refusedTap.body.code, 'busy', 'a double tap does not send twice');
  assert.equal((await call('POST', REVISION)).body.code, 'busy');
  assert.equal((await call('POST', `${REVISION}/carrito`)).body.code, 'busy');
  assert.equal((await read()).waiting.state, 'sending');
  open();
  assert.deepEqual((await Promise.all(taps)).map((tap) => tap.body.review?.state ?? tap.body.code).sort(), ['busy', 'done']);
  assert.equal(clicks(), 1);
  await settled();

  // ── No answer: nothing is assumed and nothing else is accepted ───────────
  fresh({ mode: 'sin-respuesta' });
  portal.state.scheduleDown = true;
  const silent = (await enroll((await review()).id)).body.review;
  assert.equal(silent.state, 'uncertain');
  assert.ok(silent.items.every((item) => item.outcome === 'unknown'));
  await settled();
  assert.deepEqual(states(), ['uncertain'], 'a schedule that cannot be read answers nothing');
  for (const [route, body] of [[REVISION], [`${REVISION}/carrito`], [`${REVISION}/baja/1001`]]) {
    const refused = await call('POST', route, body);
    assert.deepEqual([refused.status, refused.body.code], [409, 'uncertain'], route);
  }
  // Not even with a review that was already there.
  db.prepare(
    `INSERT INTO panel_enrollment_review (id, user_id, kind, origin, state, term, items, digest, created_at, expires_at)
     SELECT 'otra', user_id, kind, origin, 'open', term, items, digest, created_at, expires_at FROM panel_enrollment_review LIMIT 1`
  ).run();
  assert.equal((await enroll('otra')).body.code, 'uncertain');
  assert.equal(clicks(), 1);
  assert.equal(log().filter((row) => row.ok === null).length, 5, 'unknown in the history too');

  // The agent restarts: still unknown until the schedule is read, then known.
  await recoverReviews({ portal, clock, emit: () => {}, settleMs: 0 });
  assert.equal((await read()).waiting.state, 'uncertain');
  portal.state.scheduleDown = false;
  await recoverReviews({ portal, clock, emit: () => {}, settleMs: 0 });
  page = await read();
  assert.equal(page.waiting, null);
  assert.equal(page.review.state, 'reconciled');
  assert.ok(page.review.items.every((item) => item.outcome === 'in'));
  assert.equal(clicks(), 1, 'reading never sends');

  // Unanswered and not in the schedule: it did not enter, and it can be tried again.
  fresh({ mode: 'sin-respuesta' });
  const lost = await review();
  portal.submit = async (userId, { onSend }) => {
    onSend();
    throw new Error('MiCampus se cayó');
  };
  assert.equal((await enroll(lost.id)).body.review.state, 'uncertain', 'an error after the click is an unknown');
  await settled();
  page = await read();
  assert.ok(page.review.items.every((item) => item.outcome === 'out'));
  assert.equal((await review()).items.length, 5);

  // The process died in the middle: the mark of the click decides.
  fresh();
  const halfway = await review();
  db.prepare("UPDATE panel_enrollment_review SET state = 'sending' WHERE id = ?").run(halfway.id);
  await recoverReviews({ portal, clock, emit: () => {}, settleMs: 0 });
  assert.deepEqual(states(), ['stopped'], 'no mark: it never went out');
  const died = await review();
  db.prepare("UPDATE panel_enrollment_review SET state = 'sending', sent_at = ? WHERE id = ?").run(now, died.id);
  portal.state.scheduleDown = true;
  await recoverReviews({ portal, clock, emit: () => {}, settleMs: 0 });
  assert.deepEqual(states(), ['stopped', 'uncertain'], 'with the mark it is unknown');
  assert.equal((await call('POST', REVISION)).body.code, 'uncertain');
  portal.state.scheduleDown = false;
  assert.equal((await call('POST', `${REVISION}/leer`)).body.review.state, 'reconciled');

  // ── Dar de baja ──────────────────────────────────────────────────────────
  fresh();
  portal.enrollFrom(PLAN);
  await portal.readEnrolled(USER);
  db.prepare("INSERT OR REPLACE INTO class_drop_deadlines (user_id, term_code, class_nbr, delete_by, retain_by, penalty_from) VALUES (1, '3020', '23010', '2027-05-21', '2027-05-28', '2027-05-29')").run();
  const facts = (await call('POST', `${REVISION}/baja/23010`)).body.facts;
  assert.equal(facts.course.title, 'Redes II');
  assert.deepEqual(facts.credits, { before: 21, after: 17 });
  assert.equal(facts.deadlines.deleteBy, '2027-05-21');
  assert.equal(facts.level, 'delete');
  assert.equal(facts.alternative.section, '073');
  assert.equal((await call('POST', `${REVISION}/baja/23020`)).body.facts.deadlines, null, 'no deadline is invented');
  assert.equal((await call('POST', `${REVISION}/baja/99999`)).status, 404);

  const leaving = (await call('POST', `${REVISION}/baja/23010`)).body.review;
  assert.equal(leaving.kind, 'drop');
  assert.equal((await enroll(leaving.id)).body.code, 'no_review', 'the review of a drop enrolls nothing');
  for (const code of [undefined, '', 'TST-300', 'TST301']) assert.equal((await drop(leaving.id, code)).status, 400, 'the server checks the code');
  assert.equal(count('drop'), 0);
  const left = await drop(leaving.id, 'tst-301');
  assert.equal(left.status, 200);
  assert.equal(left.body.review.items[0].outcome, 'in');
  assert.match(left.body.review.items[0].message, /^Success/);
  await settled();
  page = await read();
  assert.equal(page.enrolled.credits, 17);
  assert.ok(!page.droppable.some((course) => course.code === 'TST-301'));
  assert.deepEqual([...log()].reverse().find((row) => row.action === 'drop').ok, 1);
  assert.equal((await drop(leaving.id, 'TST-301')).body.code, 'used');
  assert.equal(clicks(), 1);

  // A drop without an answer blocks an enrollment too.
  portal.state.mode = 'sin-respuesta';
  portal.state.scheduleDown = true;
  const unsure = (await call('POST', `${REVISION}/baja/23020`)).body.review;
  assert.equal((await drop(unsure.id, 'TST-302')).body.review.state, 'uncertain');
  await settled();
  assert.equal((await call('POST', REVISION)).body.code, 'uncertain');
  portal.state.scheduleDown = false;
  assert.equal((await call('POST', `${REVISION}/leer`)).body.drop.state, 'reconciled');

  // ── What an agent prepared ───────────────────────────────────────────────
  fresh();
  portal.enrollFrom(PLAN);
  await portal.readEnrolled(USER);
  const prepared = keepForStudent({ kind: 'drop', term: '3020', courseCode: 'TST-301', now });
  page = await read();
  assert.deepEqual(page.agents.map((item) => [item.kind, item.courses[0].title]), [['drop', 'Redes II']]);
  assert.equal((await drop(prepared, 'TST-301')).body.code, 'no_review', 'it cannot be confirmed as it came');
  assert.deepEqual((await call('POST', `${REVISION}/${prepared}/descartar`)).body.agents, []);
  assert.equal(clicks(), 0);

  // There is no default portal to fall back to.
  assert.throws(() => createEnrollmentReviews({ clock }), /needs a portal/);

  console.log('enrollment review: ok');
} finally {
  server.close();
  server.closeAllConnections();
  await rm(dir, { recursive: true, force: true });
}

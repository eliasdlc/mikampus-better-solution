// What mikampus says after a send went out (src/enrollmentReview.js), against
// MiCampus in memory: nothing is called enrolled, dropped or refused on weak
// evidence, and no send without an answer stays stuck forever. Every case runs
// even when one before it fails, and the end lists the ones that did.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-after-'));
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
const { createEnrollmentReviews, recoverReviews, settled } = await import('../src/enrollmentReview.js');
const { assertAgentRoute } = await import('../src/mcp/actions.js');

const USER = 1;
const TERM = { code: '3020', label: '2027-2' };
const PLAN = ['23000', '23010', '23020', '23030', '23040'];
const START = Date.parse(`${base.NOW}:00-04:00`);
let now = START;
const clock = () => now;
base.seed({ db, user: USER });
demo.seed({ db, user: USER });

let portal;
let reviews;
let deps;
function fresh({ cart = PLAN, ...options } = {}) {
  now += 2 * 60 * 60_000;
  db.exec("DELETE FROM panel_enrollment_review; DELETE FROM enrollments WHERE term = '3020'; DELETE FROM action_log;");
  portal = simulatedMiCampus({ db, term: TERM, ...options });
  portal.state.cart = [...cart];
  deps = { portal, clock, emit: () => {}, settleMs: 0 };
  reviews = createEnrollmentReviews(deps);
}
const count = (name) => portal.state.calls.filter(([call]) => call === name).length;

const app = express();
app.use(express.json(), (req, res, next) => {
  req.userId = USER;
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
const review = async (body = {}) => {
  const made = await call('POST', REVISION, body);
  assert.ok(made.body.review, `a review was made: ${JSON.stringify(made.body)}`);
  return made.body.review;
};
const read = async () => (await call('GET', REVISION)).body;
const readAgain = async () => (await call('POST', `${REVISION}/leer`)).body;
const enroll = (reviewId) => call('POST', '/enroll', { reviewId });
const startDrop = (classNbr) => call('POST', `${REVISION}/baja/${classNbr}`);
const drop = (reviewId, confirmCode) => call('POST', '/my-schedule/drop', { reviewId, confirmCode });
const outcomes = (last) => Object.fromEntries(last.items.map((item) => [item.classNbr, item.outcome]));
const stateOf = (id) => db.prepare('SELECT state FROM panel_enrollment_review WHERE id = ?').get(id).state;
/** The five of the plan, already in the schedule of MiCampus and of mikampus. */
async function enrolledAlready() {
  portal.enrollFrom(PLAN);
  await portal.readEnrolled(USER);
}

const failures = [];
async function check(name, run) {
  try {
    await run();
    await settled();
  } catch (error) {
    failures.push(name);
    console.error(`✗ ${name}\n  ${error.message.split('\n').slice(0, 6).join('\n  ')}`);
  }
}

try {
  // ── 1. Weak evidence ─────────────────────────────────────────────────────
  await check('silence, and the schedule says one is on the waiting list: it is not enrolled', async () => {
    fresh({ mode: 'sin-respuesta' });
    portal.state.scheduleDown = true;
    const { id } = await review();
    await enroll(id);
    await settled();
    portal.state.scheduleDown = false;
    portal.state.enrolled.delete('23010');
    portal.state.waitlisted.add('23010');
    const page = await readAgain();
    assert.equal(page.review.state, 'reconciled');
    assert.deepEqual(outcomes(page.review), { 23000: 'in', 23010: 'waitlisted', 23020: 'in', 23030: 'in', 23040: 'in' });
    assert.equal(page.enrolled.credits, 17, 'a class that waits counts no credits');
    assert.deepEqual(page.waitlisted.map((course) => course.code), ['TST-301']);
    assert.match(page.review.items[1].message, /lista de espera/);
  });

  await check('MiCampus says it is on the waiting list: its own outcome, and it is not sent again', async () => {
    fresh({ mode: 'espera', full: ['23010'] });
    const { id } = await review();
    const answered = (await enroll(id)).body.review;
    assert.equal(answered.state, 'done');
    assert.equal(answered.items[1].outcome, 'waitlisted');
    await settled();
    const page = await read();
    assert.equal(page.enrolled.credits, 17);
    assert.deepEqual(page.waitlisted.map((course) => course.title), ['Redes II']);
    assert.equal((await call('POST', REVISION)).body.code, 'empty', 'nothing is left to send');
  });

  await check('MiCampus said yes and the schedule read after says it waits: it waits', async () => {
    fresh();
    const { id } = await review();
    const { readEnrolled } = portal;
    portal.readEnrolled = (...args) => {
      portal.state.enrolled.delete('23010');
      portal.state.waitlisted.add('23010');
      return readEnrolled(...args);
    };
    await enroll(id);
    await settled();
    const page = await read();
    assert.equal(page.review.items[1].outcome, 'waitlisted');
    assert.equal(page.enrolled.credits, 17);
  });

  for (const [what, spoil] of [
    ['a header that cannot be read', () => portal.state.unread.push('Materia sin código')],
    ['a status that is not known', () => {
      const { readEnrolled } = portal;
      portal.readEnrolled = async (...args) => {
        const read = await readEnrolled(...args);
        return { ...read, classes: [...read.classes, { classNbr: '23010', status: null }] };
      };
    }],
  ]) {
    await check(`an enrollment without an answer and ${what}: still not known`, async () => {
      fresh({ mode: 'sin-respuesta' });
      const { id } = await review();
      const { submit } = portal;
      portal.submit = async (...args) => {
        const answer = await submit(...args);
        portal.state.enrolled.delete('23010');
        spoil();
        return answer;
      };
      await enroll(id);
      await settled();
      assert.equal(stateOf(id), 'uncertain');
      assert.equal((await call('POST', REVISION)).body.code, 'uncertain', 'nothing else is sent');
      assert.match((await read()).review.note, /No pude leer/);
    });

    await check(`a drop without an answer and ${what}: it is not called dropped`, async () => {
      fresh({ mode: 'sin-respuesta' });
      await enrolledAlready();
      const made = (await startDrop('23010')).body;
      spoil();
      const id = (made.review ?? made).id;
      await drop(id, 'TST-301');
      await settled();
      assert.equal(stateOf(id), 'uncertain');
    });
  }

  // ── 2. A restart right after the click ───────────────────────────────────
  await check('a restart right after the click waits before it believes a "no"', async () => {
    fresh();
    const { id } = await review();
    db.prepare("UPDATE panel_enrollment_review SET state = 'sending', sent_at = ? WHERE id = ?").run(now, id);
    // MiCampus shows it a moment later.
    setTimeout(() => portal.enrollFrom(PLAN), 150);
    await recoverReviews({ ...deps, settleMs: 300 });
    const page = await read();
    assert.equal(page.review.state, 'reconciled');
    assert.ok(page.review.items.every((item) => item.outcome === 'in'), 'they entered');
  });

  await check('a "no" needs two readings that agree', async () => {
    fresh();
    const { id } = await review();
    db.prepare("UPDATE panel_enrollment_review SET state = 'sending', sent_at = ? WHERE id = ?").run(now - 60_000, id);
    // The first reading comes too early, long after the send as it is.
    const { readEnrolled } = portal;
    portal.readEnrolled = async (...args) => {
      const seen = await readEnrolled(...args);
      portal.enrollFrom(PLAN);
      return seen;
    };
    await recoverReviews(deps);
    assert.ok((await read()).review.items.every((item) => item.outcome === 'in'));

    fresh();
    const lost = await review();
    db.prepare("UPDATE panel_enrollment_review SET state = 'sending', sent_at = ? WHERE id = ?").run(now - 60_000, lost.id);
    await recoverReviews(deps);
    assert.ok((await read()).review.items.every((item) => item.outcome === 'out'));
    assert.equal(count('readEnrolled'), 2);
  });

  // ── 3. Never stuck ───────────────────────────────────────────────────────
  await check('after three readings that fail the student closes it by hand, as unknown', async () => {
    fresh({ mode: 'sin-respuesta' });
    portal.state.scheduleDown = true;
    const { id } = await review();
    await enroll(id);
    await settled();
    const close = () => call('POST', `${REVISION}/${id}/cerrar`);
    assert.equal((await read()).waiting.closable, false);
    assert.deepEqual([(await close()).status, (await close()).body.code], [409, 'not_yet'], 'not before trying');
    await readAgain();
    assert.equal((await readAgain()).waiting.closable, true);
    const closed = await close();
    assert.equal(closed.status, 200);
    assert.equal(closed.body.waiting, null);
    assert.equal(closed.body.review.state, 'closed');
    assert.ok(closed.body.review.items.every((item) => item.outcome === 'unknown'), 'neither in nor out');
    assert.equal(closed.body.enrolled.courses.length, 0, 'nothing is counted as enrolled');
    const line = db.prepare('SELECT detail, ok FROM action_log ORDER BY id DESC LIMIT 1').get();
    assert.equal(line.ok, null);
    assert.match(line.detail, /cerrado a mano/);
    portal.state.cart = [...PLAN];
    assert.ok(await review(), 'and a new review can be made');
    assert.equal(count('click'), 1, 'closing sends nothing');
    assert.equal((await call('POST', `${REVISION}/${id}/vista`)).body.review.seen, true);
  });

  await check('an agent does not reach the route that closes', async () => {
    assert.throws(() => assertAgentRoute(`/api${REVISION}/x/cerrar`), /solo el estudiante/);
  });

  // ── 4. The database fails after the click ────────────────────────────────
  await check('the log fails after the answer: the answer is kept', async () => {
    fresh();
    const { id } = await review();
    db.exec("CREATE TRIGGER broken BEFORE INSERT ON action_log BEGIN SELECT RAISE(FAIL, 'disk full'); END");
    try {
      const sent = await enroll(id);
      assert.equal(sent.body.review?.state, 'done');
      await settled();
    } finally {
      db.exec('DROP TRIGGER broken');
    }
    assert.equal(stateOf(id), 'done');
  });

  for (const kind of ['enroll', 'drop']) {
    await check(`the answer of a ${kind} cannot be saved: it is not known, and the schedule says`, async () => {
      fresh();
      if (kind === 'drop') await enrolledAlready();
      const made = kind === 'drop' ? (await startDrop('23010')).body : null;
      const id = made ? (made.review ?? made).id : (await review()).id;
      db.exec("CREATE TRIGGER broken BEFORE UPDATE OF state ON panel_enrollment_review WHEN NEW.state = 'done' BEGIN SELECT RAISE(FAIL, 'disk full'); END");
      try {
        const sent = kind === 'drop' ? await drop(id, 'TST-301') : await enroll(id);
        assert.equal(sent.body.review?.state, 'uncertain');
        await settled();
      } finally {
        db.exec('DROP TRIGGER broken');
      }
      assert.equal(stateOf(id), 'reconciled');
      assert.equal(count('click'), 1);
    });
  }

  await check('not even "not known" can be saved: the next look at the page picks it up', async () => {
    fresh();
    const { id } = await review();
    db.exec("CREATE TRIGGER broken BEFORE UPDATE OF state ON panel_enrollment_review WHEN OLD.state = 'sending' BEGIN SELECT RAISE(FAIL, 'disk full'); END");
    try {
      assert.equal((await enroll(id)).status, 500);
      await settled();
    } finally {
      db.exec('DROP TRIGGER broken');
    }
    assert.notEqual((await read()).waiting?.state, 'sending', 'nobody is sending it anymore');
    await settled();
    assert.equal(stateOf(id), 'reconciled');
  });

  // ── 5. The page asks what happened with one send ─────────────────────────
  await check('one review can be read by its id after the connection failed', async () => {
    fresh();
    const { id } = await review();
    const at = `${REVISION}/envio/${id}`;
    assert.equal((await call('GET', at)).body.review?.state, 'open');
    await enroll(id);
    assert.equal((await call('GET', at)).body.review?.state, 'done');
    assert.equal((await call('GET', `${REVISION}/envio/otra`)).status, 404);
  });

  // ── 6. The facts of a drop belong to its review ──────────────────────────
  await check('a drop answers its review and its facts together', async () => {
    fresh();
    await enrolledAlready();
    const { body } = await startDrop('23010');
    assert.deepEqual(body.review?.items.map((item) => item.classNbr), ['23010']);
    assert.equal(body.facts?.course.code, 'TST-301');
    assert.deepEqual(body.facts.credits, { before: 21, after: 17 });
  });

  await check('the review of a drop does not outlive the day whose deadlines it shows', async () => {
    fresh();
    await enrolledAlready();
    const kept = now;
    try {
      now = Date.parse('2027-01-21T23:57:00-04:00');
      const { body } = await startDrop('23010');
      const made = body.review ?? body;
      assert.equal(made.expiresInMs, 3 * 60_000);
      now += 4 * 60_000;
      assert.equal((await drop(made.id, 'TST-301')).body.code, 'expired');
      assert.equal(count('click'), 0);
    } finally {
      now = kept;
    }
  });

  // ── 7. Two classes of one course ─────────────────────────────────────────
  const setComponent = db.prepare("UPDATE sections SET component = ? WHERE class_nbr = ? AND term = '3020'");
  await check('two lectures of one course are refused, not shown as a practice', async () => {
    fresh({ cart: ['23010', '23011'] });
    const made = await call('POST', REVISION, { asCart: true });
    assert.deepEqual([made.status, made.body.code], [409, 'two_sections']);
    assert.match(made.body.error, /Redes II \(072 y 073\)/);
  });
  await check('the practice is the one MiCampus calls so, whatever its place', async () => {
    setComponent.run('PRA', '23011');
    try {
      fresh({ cart: ['23011', '23010'] });
      const made = await review({ asCart: true });
      assert.deepEqual(made.items.map((item) => [item.classNbr, item.practice, item.credits]), [['23011', true, null], ['23010', false, 4]]);
      portal.enrollFrom(['23011', '23010']);
      await portal.readEnrolled(USER);
      setComponent.run('PRA', '23010');
      setComponent.run('TEO', '23011');
      const { body } = await startDrop('23010');
      assert.deepEqual((body.review ?? body).items.map((item) => [item.classNbr, item.practice, item.credits]), [['23010', true, null], ['23011', false, 4]]);
    } finally {
      setComponent.run('TEO', '23010');
      setComponent.run('TEO', '23011');
    }
  });

  // ── The last look at the clock is right before the click ─────────────────
  await check('a review that expires on the way to the click is not sent', async () => {
    fresh();
    const { id } = await review();
    const { submit } = portal;
    portal.submit = (...args) => {
      now += 11 * 60_000;
      return submit(...args);
    };
    const sent = await enroll(id);
    assert.equal(sent.body.code, 'stopped');
    assert.match(sent.body.error, /venció/);
    assert.equal(count('click'), 0);
  });
} finally {
  server.close();
  server.closeAllConnections();
  await rm(dir, { recursive: true, force: true });
}

assert.deepEqual(failures, [], `${failures.length} case(s) failed`);
console.log('✓ después de enviar: nada se da por hecho con evidencia floja y nada se queda trancado');

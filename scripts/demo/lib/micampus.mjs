// MiCampus in memory, for the demo server and the tests of the reviews: the
// `portal` that createEnrollmentReviews receives (src/enrollmentReview.js). It
// opens no browser and no connection, and scripts/test-enroll-guard.mjs fails
// if anything under scripts/demo/ loads the real one.
//
// What it answers to a send, `mode`:
//   entran         every class enters
//   llena          the classes in `full` filled a moment ago, the rest enters
//   sin-respuesta  it takes everything and never answers
//   espera         the classes in `full` go to the waiting list, the rest enters
//   cambio         `intruder`, a class nobody reviewed, got into the cart: it stops before sending
//
// The comparison before the send and the reading of the answers are the real
// ones (src/peoplesoft/finalStep.js), over the rows this cart would show.
import { differenceFromReview, readAnswers } from '../../../src/peoplesoft/finalStep.js';

export const MODES = ['entran', 'llena', 'sin-respuesta', 'espera', 'cambio'];

export function simulatedMiCampus({ db, term, mode = 'entran', full = [], intruder = '23011', delayMs = 0 }) {
  const state = {
    mode,
    full: new Set(full),
    cart: [],
    enrolled: new Set(),
    /** On the waiting list: in the schedule, but not enrolled. */
    waitlisted: new Set(),
    /** Headers of the schedule that cannot be read, as src/enrollments.js reports them. */
    unread: [],
    /** Every call, in order: what a test reads to know what was sent. */
    calls: [],
    /** The schedule cannot be read while this is on. */
    scheduleDown: false,
  };
  const pause = () => (delayMs ? new Promise((resolve) => setTimeout(resolve, delayMs)) : null);

  const section = (classNbr) =>
    db
      .prepare(
        `SELECT s.id, s.course_id AS courseId, s.class_nbr AS classNbr, s.section, s.meetings, c.code, c.subject, c.catalog_nbr AS catalogNbr, c.title, c.credits,
                (SELECT seats_open FROM seats_snapshot WHERE section_id = s.id ORDER BY captured_at DESC, id DESC LIMIT 1) AS open,
                (SELECT seats_cap FROM seats_snapshot WHERE section_id = s.id ORDER BY captured_at DESC, id DESC LIMIT 1) AS capacity
         FROM sections s JOIN courses c ON c.id = s.course_id WHERE s.term = ? AND s.class_nbr = ?`
      )
      .get(term.code, String(classNbr));
  const labelOf = (row) => `${row.subject} ${row.subject}${row.catalogNbr}-${row.section} (${row.classNbr})`;
  const seatsNow = (row) => (state.full.has(row.classNbr) ? 0 : row.open);

  const listed = () => [
    ...[...state.enrolled].map((classNbr) => ({ classNbr, status: 'enrolled' })),
    ...[...state.waitlisted].map((classNbr) => ({ classNbr, status: 'waitlisted' })),
  ];

  // Writes what a real sync would leave in the schedule of mikampus.
  const saveSchedule = (userId) => {
    db.prepare('DELETE FROM enrollments WHERE user_id = ? AND term = ?').run(userId, term.code);
    for (const { classNbr, status } of listed()) {
      const row = section(classNbr);
      db.prepare('INSERT INTO enrollments (user_id, term, course_id, section_id, status, units) VALUES (?, ?, ?, ?, ?, ?)').run(userId, term.code, row.courseId, row.id, status, row.credits);
    }
  };

  return {
    state,
    enrollFrom: (numbers) => {
      for (const number of numbers) state.enrolled.add(String(number));
    },
    async readCart() {
      state.calls.push(['readCart']);
      await pause();
      return state.cart.map((number, index) => {
        const row = section(number);
        return {
          index,
          classLabel: labelOf(row),
          courseCode: row.code,
          title: row.title,
          section: row.section,
          classNbr: row.classNbr,
          instructor: null,
          credits: row.credits,
          campus: null,
          meetings: JSON.parse(row.meetings ?? '[]'),
          status: seatsNow(row) > 0 ? 'open' : 'closed',
        };
      });
    },
    async readSeats(userId, _term, codes) {
      state.calls.push(['readSeats', ...codes]);
      await pause();
      const seats = {};
      for (const { classNbr } of db
        .prepare(`SELECT s.class_nbr AS classNbr FROM sections s JOIN courses c ON c.id = s.course_id WHERE s.term = ? AND c.code IN (${codes.map(() => '?').join(', ')})`)
        .all(term.code, ...codes)) {
        const row = section(classNbr);
        const open = seatsNow(row);
        if (open !== row.open) {
          db.prepare(
            "INSERT INTO seats_snapshot (section_id, status, seats_open, seats_cap, wait_total, captured_at) SELECT section_id, 'closed', 0, seats_cap, 0, datetime(captured_at, '+2 minutes') FROM seats_snapshot WHERE section_id = ? ORDER BY captured_at DESC, id DESC LIMIT 1"
          ).run(row.id);
        }
        const at = db.prepare('SELECT MAX(captured_at) AS at FROM seats_snapshot WHERE section_id = ?').get(row.id).at;
        seats[classNbr] = { open, capacity: row.capacity, full: open === null ? null : open <= 0, at: at && `${at.replace(' ', 'T')}Z` };
      }
      return seats;
    },
    async arrangeCart(userId, _term, { remove, add }) {
      state.calls.push(['arrangeCart', remove.map((item) => item.classNbr), add.map((item) => item.classNbr)]);
      await pause();
      const gone = new Set(remove.map((item) => item.classNbr));
      state.cart = [...state.cart.filter((number) => !gone.has(number)), ...add.flatMap((item) => [item.classNbr, item.practiceNbr].filter(Boolean))];
    },
    async submit(userId, { expected, termCode, onSend }) {
      state.calls.push(['submit', expected.map((item) => item.classNbr)]);
      await pause();
      if (state.mode === 'cambio') {
        // Once: the review that follows finds it in the cart and says so.
        state.cart.push(intruder);
        state.mode = 'entran';
      }
      const rows = state.cart.map((number) => ({ label: labelOf(section(number)), message: '' }));
      const difference = differenceFromReview(expected, { termCode: term.code, rows }, { termCode });
      if (difference) return { ok: false, sent: false, complete: false, reason: difference, results: [] };
      onSend();
      state.calls.push(['click']);
      const isFull = (number) => state.mode === 'llena' && state.full.has(number);
      const waits = (number) => state.mode === 'espera' && state.full.has(number);
      for (const number of state.cart) if (!isFull(number)) (waits(number) ? state.waitlisted : state.enrolled).add(number);
      const answers = state.cart.map((number) => ({
        label: labelOf(section(number)),
        message: isFull(number)
          ? `Error: Class ${number} is full. You cannot enroll in this class at this time.`
          : waits(number)
            ? `Message: Class ${number} is full. You have been placed on the wait list in position number 3.`
            : 'Success: This class has been added to your schedule.',
      }));
      state.cart = state.cart.filter(isFull);
      if (state.mode === 'sin-respuesta') return { ok: true, sent: true, ...readAnswers(expected, []), note: 'MiCampus dejó de contestar.' };
      return { ok: true, sent: true, ...readAnswers(expected, answers) };
    },
    async drop(userId, { term: termCode, courseCode, expected, onSend }) {
      state.calls.push(['drop', courseCode]);
      await pause();
      const rows = [...state.enrolled].map(section).filter((row) => row.code === courseCode).map((row) => ({ label: labelOf(row), message: '' }));
      const difference = differenceFromReview(expected, { termCode: term.code, rows }, { termCode });
      if (difference) throw new Error(difference);
      onSend();
      state.calls.push(['click']);
      for (const item of expected) state.enrolled.delete(item.classNbr);
      if (state.mode === 'sin-respuesta') return { ok: false, sent: true, outcome: 'unknown', message: 'MiCampus no contestó si la baja se hizo.' };
      return { ok: true, sent: true, outcome: 'in', message: 'Success: This class has been removed from your schedule.' };
    },
    async readEnrolled(userId) {
      state.calls.push(['readEnrolled']);
      await pause();
      if (state.scheduleDown) throw new Error('MiCampus no abre el horario');
      saveSchedule(userId);
      return { classes: listed(), unread: [...state.unread] };
    },
  };
}

// The rules of Inscripción (src/shared/panel/enrollment.ts): the phase, the
// appointment, what can stop the student, why each course is in the proposal,
// the seats of today and yesterday, clashes, the section choices, the way out
// when a section fills and the lighter plan. Pure: the clock is an argument.
import assert from 'node:assert/strict';

const {
  enrollmentPhase,
  appointmentOf,
  holdsReading,
  debtReading,
  courseWhy,
  seatReading,
  planClashes,
  sectionChoices,
  fullReplacement,
  lighterPlan,
  planCredits,
} = await import('../src/shared/panel/enrollment.ts');

const at = (local) => Date.parse(`${local}:00-04:00`);
const NOW = at('2027-01-19T13:50');

// ── Phase ───────────────────────────────────────────────────────────────────
const window = { startsAt: '2027-04-26T08:00:00', endsAt: '2027-04-30T23:59:00', precision: 'datetime' };
assert.equal(enrollmentPhase({ window, offerPublished: false, enrolled: false, now: NOW }), 'far');
assert.equal(enrollmentPhase({ window, offerPublished: true, enrolled: false, now: NOW }), 'published');
assert.equal(enrollmentPhase({ window, offerPublished: true, enrolled: false, now: at('2027-04-26T08:01') }), 'open');
assert.equal(enrollmentPhase({ window, offerPublished: true, enrolled: false, now: at('2027-05-01T00:01') }), 'closed');
assert.equal(enrollmentPhase({ window, offerPublished: true, enrolled: true, now: at('2027-04-26T09:00') }), 'enrolled');
assert.equal(enrollmentPhase({ window: null, offerPublished: false, enrolled: false, now: NOW }), 'far', 'no appointment yet still plans');
// A date-only window opens at the start of its day and closes at its end, in Santo Domingo.
const byDate = { startsAt: '2027-04-26', endsAt: '2027-04-30', precision: 'date' };
assert.equal(enrollmentPhase({ window: byDate, offerPublished: false, enrolled: false, now: at('2027-04-26T00:05') }), 'open');
assert.equal(enrollmentPhase({ window: byDate, offerPublished: false, enrolled: false, now: at('2027-04-30T23:00') }), 'open');

// ── Appointment ─────────────────────────────────────────────────────────────
assert.equal(appointmentOf(null, NOW), null, 'no appointment is said as none, never a date');
const appointment = appointmentOf(window, NOW);
assert.equal(appointment.days, 97, 'January 19 to April 26 is 97 days');
assert.equal(appointment.startsAt, '2027-04-26T08:00:00');
assert.equal(appointment.precision, 'datetime');
assert.equal(appointmentOf(window, at('2027-04-22T10:00')).days, 4);

// ── Holds: unknown without a reading, and never "it blocks" ─────────────────
assert.deepEqual(holdsReading({ holds: [], readAt: null }), { known: false, items: [] });
assert.deepEqual(holdsReading({ holds: [], readAt: '2027-01-19 17:48:00' }), { known: true, readAt: '2027-01-19 17:48:00', items: [] });
const held = holdsReading({
  holds: [{ code: null, title: 'Registro: falta tu acta de nacimiento', description: 'Se quita en Registro, no en línea.', severity: 'unknown', link: null }],
  readAt: '2027-01-19 17:48:00',
});
assert.equal(held.items.length, 1);
assert.equal(held.items[0].says, 'Se quita en Registro, no en línea.', 'the hold says what it says');
assert.equal('blocks' in held.items[0], false, 'whether a hold blocks is unknown to MiCampus: no field claims it');

// ── Debt ────────────────────────────────────────────────────────────────────
assert.deepEqual(debtReading(null, NOW), { known: false });
const debt = debtReading(
  {
    charges: [
      { description: 'Cuota 3 de 3', term: '2027-1', dueOn: '2027-02-19', cents: 1845000, currency: 'DOP' },
      { description: 'Cuota 2 de 3', term: '2027-1', dueOn: '2027-01-22', cents: 1845000, currency: 'DOP' },
    ],
  },
  NOW
);
assert.equal(debt.known, true);
assert.equal(debt.overdue.length, 0);
assert.equal(debt.next.label, 'Cuota 2 de 3', 'the soonest charge comes first');
assert.equal(debt.next.daysLeft, 3);
const late = debtReading({ charges: [{ description: 'Cuota 1 de 3', term: '2027-1', dueOn: '2027-01-15', cents: 100, currency: 'DOP' }] }, NOW);
assert.equal(late.overdue.length, 1, 'a charge past its day is overdue');
assert.equal(late.next, null);

// ── Why a course is there ───────────────────────────────────────────────────
const plan = {
  courses: {
    'TST-205': { code: 'TST-205', title: 'Ingeniería de software I', prereqs: [] },
    'TST-301': { code: 'TST-301', title: 'Ingeniería de software II', prereqs: ['TST-205'] },
    'TST-401': { code: 'TST-401', title: 'Calidad de software', prereqs: ['TST-301'] },
    'TST-402': { code: 'TST-402', title: 'Trabajo de grado', prereqs: ['TST-301', 'TST-305'] },
    'TST-305': { code: 'TST-305', title: 'Gestión de proyectos', prereqs: ['TST-110'] },
    'TST-110': { code: 'TST-110', title: 'Ingeniería de requisitos', prereqs: [] },
    'TST-399': { code: 'TST-399', title: 'Electiva profesional I', prereqs: [] },
    'TST-310': { code: 'TST-310', title: 'Auditoría de sistemas', prereqs: ['TST-999'] },
  },
};
const standing = { inProgress: new Set(['TST-205']), pending: new Set(['TST-301', 'TST-401', 'TST-402', 'TST-305', 'TST-399', 'TST-310', 'TST-999']) };
const why = courseWhy('TST-301', plan, standing);
assert.deepEqual(why.opens, ['Calidad de software', 'Trabajo de grado']);
assert.deepEqual(why.asks, [{ code: 'TST-205', title: 'Ingeniería de software I', status: 'en_curso' }]);
assert.deepEqual(courseWhy('TST-305', plan, standing).asks, [{ code: 'TST-110', title: 'Ingeniería de requisitos', status: 'aprobada' }]);
assert.deepEqual(courseWhy('TST-399', plan, standing), { opens: [], asks: [], known: true });
assert.equal(courseWhy('TST-310', plan, standing).asks[0].status, 'falta');
assert.equal(courseWhy('TST-310', plan, standing).asks[0].title, 'TST-999', 'a prerequisite the pensum does not name keeps its code');
assert.deepEqual(courseWhy('TST-301', null, standing), { opens: [], asks: [], known: false }, 'without the pensum the reason is unknown');

// ── Seats: today's reading and yesterday's, each with its hour ──────────────
assert.deepEqual(seatReading([], NOW), { latest: null, previous: null });
const seats = seatReading(
  [
    { status: 'open', seatsOpen: 9, seatsCap: 30, capturedAt: '2027-01-18 17:00:00' },
    { status: 'open', seatsOpen: 6, seatsCap: 30, capturedAt: '2027-01-19 17:48:00' },
    { status: 'open', seatsOpen: 7, seatsCap: 30, capturedAt: '2027-01-19 12:00:00' },
  ],
  NOW
);
assert.equal(seats.latest.open, 6);
assert.equal(seats.latest.capacity, 30);
assert.equal(seats.latest.at, '2027-01-19T17:48:00.000Z', 'the sync log keeps UTC without a Z');
assert.equal(seats.previous.open, 9, 'yesterday is the last reading before today started');
assert.equal(seatReading([{ status: 'open', seatsOpen: 5, seatsCap: 30, capturedAt: '2027-01-19 12:00:00' }], NOW).previous, null);
assert.equal(seatReading([{ status: 'closed', seatsOpen: null, seatsCap: 30, capturedAt: '2027-01-19 12:00:00' }], NOW).latest.full, true);
assert.equal(seatReading([{ status: 'open', seatsOpen: 0, seatsCap: 30, capturedAt: '2027-01-19 12:00:00' }], NOW).latest.full, true);
assert.equal(seatReading([{ status: 'open', seatsOpen: 3, seatsCap: 30, capturedAt: '2027-01-19 12:00:00' }], NOW).latest.full, false);

// ── Clashes ─────────────────────────────────────────────────────────────────
const ing = { courseId: 1, title: 'Ingeniería de software II', meetings: [{ days: ['Mo', 'We'], start: '08:00', end: '10:00' }] };
const redes071 = { courseId: 2, title: 'Redes II', meetings: [{ days: ['Mo', 'We'], start: '08:00', end: '10:00' }] };
const redes073 = { courseId: 2, title: 'Redes II', meetings: [{ days: ['Tu', 'Th'], start: '18:00', end: '20:00' }] };
const ia = { courseId: 3, title: 'Inteligencia artificial', meetings: [{ days: ['Mo', 'We'], start: '10:00', end: '12:00' }] };
assert.deepEqual(planClashes([ing, ia, redes073]), [], 'touching edges are not a clash');
const clash = planClashes([ing, redes071, ia]);
assert.equal(clash.length, 1);
assert.deepEqual(clash[0].titles, ['Ingeniería de software II', 'Redes II']);
assert.deepEqual(clash[0].days, ['Mo', 'We']);
assert.equal(clash[0].start, '08:00');
assert.equal(clash[0].end, '10:00');

// ── Section choices: seats and clash before choosing; a full one is not a choice ──
const sections = [
  { id: 72, section: '072', meetings: [{ days: ['Tu', 'Th'], start: '08:00', end: '10:00' }], seats: { latest: { open: 6, capacity: 30, full: false } } },
  { id: 73, section: '073', meetings: redes073.meetings, seats: { latest: { open: 11, capacity: 30, full: false } } },
  { id: 71, section: '071', meetings: redes071.meetings, seats: { latest: { open: 14, capacity: 30, full: false } } },
  { id: 74, section: '074', meetings: [{ days: ['Mo', 'We'], start: '14:00', end: '16:00' }], seats: { latest: { open: 0, capacity: 30, full: true } } },
];
const choices = sectionChoices({ sections, others: [ing, ia], currentSectionId: 72 });
assert.deepEqual(
  choices.map((c) => [c.id, c.current, c.clashWith, c.choosable]),
  [
    [72, true, [], true],
    [73, false, [], true],
    [71, false, ['Ingeniería de software II'], true],
    [74, false, [], false],
  ]
);
const unknownSeats = sectionChoices({ sections: [{ id: 9, section: '09', meetings: [], seats: { latest: null } }], others: [], currentSectionId: null });
assert.equal(unknownSeats[0].choosable, true, 'unknown seats are not "full"');
assert.equal(unknownSeats[0].full, null);

// ── An accepted plan never moves by itself: it proposes the way out ─────────
const filled = sections.map((s) => (s.id === 72 ? { ...s, seats: { latest: { open: 0, capacity: 30, full: true } } } : s));
assert.equal(fullReplacement({ sections: filled, others: [ing, ia], currentSectionId: 72 }).id, 73, 'the open one that fits');
assert.equal(fullReplacement({ sections, others: [ing, ia], currentSectionId: 72 }), null, 'nothing to propose while it has seats');
assert.equal(
  fullReplacement({ sections: filled.filter((s) => s.id !== 73), others: [ing, ia], currentSectionId: 72 }),
  null,
  'a clashing or full section is never the way out'
);

// ── The lighter plan and the credits ────────────────────────────────────────
const courses = [
  { code: 'A', title: 'Ingeniería de software II', credits: 4, opens: 3 },
  { code: 'B', title: 'Redes II', credits: 4, opens: 1 },
  { code: 'E', title: 'Electiva profesional I', credits: 5, opens: 0 },
];
assert.equal(planCredits(courses), 13);
assert.equal(planCredits([{ credits: 4 }, { credits: null }]), null, 'one unknown credit makes the total unknown');
const lighter = lighterPlan(courses);
assert.equal(lighter.drop.code, 'E', 'drops the one that opens nothing');
assert.equal(lighter.credits, 8);
assert.equal(lighter.courses, 2);
assert.equal(lighterPlan([courses[0]]), null, 'one course has nothing lighter');
assert.equal(lighterPlan([courses[0], courses[1]]).drop.code, 'B', 'else the one that opens least');

console.log('panel inscripción: ok');

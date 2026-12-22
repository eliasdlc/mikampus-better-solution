// What Inscripción says about a send to MiCampus (web/src/panel/inscripcion/
// reviewCopy.ts): it never counts a practice as a course, never says "entró"
// without an answer, and never invents a date, a seat or an amount.
import assert from 'node:assert/strict';

const copy = await import('../web/src/panel/inscripcion/reviewCopy.ts');
const plain = (text) => text.replaceAll(' ', ' ');

const item = (extra) => ({
  classNbr: '1', code: 'TST-1', title: 'Redes', section: '072', credits: 4, practice: false, meetings: [],
  status: null, seats: null, outcome: null, full: false, message: null, ...extra,
});
const review = (items, extra = {}) => ({ id: 'r', kind: 'enroll', state: 'done', termLabel: '2027-2', items, seen: false, note: null, finishedAt: null, ...extra });
const reviews = (last, enrolled = []) => ({ review: last, enrolled: { courses: enrolled.map((code) => ({ code })) } });

// ── What changes ────────────────────────────────────────────────────────────
const practice = item({ classNbr: '2', practice: true, credits: null });
assert.equal(copy.addsLine(review([item(), practice])), 'Se agrega 1 materia, 4 créditos, a tu inscripción de 2027-2.');
assert.equal(copy.addsLine(review([item(), item({ classNbr: '3', code: 'TST-2', credits: 5 })])), 'Se agregan 2 materias, 9 créditos, a tu inscripción de 2027-2.');
assert.equal(copy.totalCredits([{ credits: 4 }, { credits: null }]), null, 'an unknown credit is not a zero');

assert.deepEqual(copy.itemSeats({ seats: { open: 8 } }), { few: false, text: '8 cupos' });
assert.deepEqual(copy.itemSeats({ seats: { open: 2 } }), { few: true, text: 'quedan 2' });
assert.deepEqual(copy.itemSeats({ seats: { open: 0 } }), { few: true, text: 'llena' });
assert.deepEqual(copy.itemSeats({ seats: null, status: 'open' }), { few: false, text: 'con cupo' });
assert.deepEqual(copy.itemSeats({ seats: null, status: null }), { few: false, text: 'cupos sin leer' });

// A closed section can still show open seats: full goes first.
assert.deepEqual(copy.itemSeats({ seats: { open: 4, full: true } }), { few: true, text: 'llena' });
assert.deepEqual(copy.itemSeats({ seats: { open: 4, full: true }, status: 'waitlist' }), { few: true, text: 'lista de espera' });
assert.deepEqual(copy.itemSeats({ seats: null, status: 'waitlist' }), { few: true, text: 'lista de espera' });

// ── A confirmation that failed ──────────────────────────────────────────────
for (const code of ['no_review', 'expired', 'changed', 'already_in', 'code', 'stopped']) assert.equal(copy.sendFate(code, undefined), 'nothing', code);
for (const code of [null, 'error', 'used']) {
  assert.equal(copy.sendFate(code, undefined), 'reading', 'a lost connection or an error of the server proves nothing');
  for (const state of ['open', 'expired', 'stopped', 'discarded']) assert.equal(copy.sendFate(code, state), 'nothing', state);
  for (const state of ['sending', 'uncertain', 'done', 'reconciled', 'closed']) assert.equal(copy.sendFate(code, state), 'sent', state);
}

// ── The waiting list ────────────────────────────────────────────────────────
const waits = item({ classNbr: '7', code: 'TST-7', title: 'Física', outcome: 'waitlisted' });
assert.equal(copy.answerWord(waits), 'en lista de espera');
assert.equal(copy.partialTitle(review([item({ classNbr: '5', code: 'TST-5', outcome: 'in' }), waits, item({ outcome: 'out' })])), 'Entró 1 de 3. Redes no entró', 'waiting is not entering');
assert.equal(copy.partialTitle(review([waits, item({ outcome: 'out' })])), 'Redes no entró');
assert.deepEqual(copy.pendingOut(reviews(review([waits]))), [], 'and it is not out either');
assert.equal(copy.waitlistTitle([{ title: 'Física' }]), 'Física está en lista de espera');
assert.equal(copy.waitlistTitle([{ title: 'Física' }, { title: 'Redes' }]), '2 materias están en lista de espera');

// ── What MiCampus answered ──────────────────────────────────────────────────
const entered = item({ classNbr: '5', code: 'TST-5', title: 'Métodos', outcome: 'in' });
const full = item({ outcome: 'out', full: true });
assert.equal(copy.partialTitle(review([entered, full])), 'Entró 1 de 2. Redes se llenó mientras confirmabas');
assert.equal(copy.partialTitle(review([entered, item({ outcome: 'out' })])), 'Entró 1 de 2. Redes no entró');
assert.equal(copy.partialTitle(review([full])), 'Redes se llenó mientras confirmabas');
assert.equal(copy.partialTitle(review([item({ outcome: 'out' }), item({ code: 'TST-9', outcome: 'out' })])), 'No entró ninguna de las 2');
assert.equal(copy.answerWord({ outcome: 'unknown', full: false }), 'sin respuesta');

assert.deepEqual(copy.pendingOut(reviews(review([entered, full]))).map((course) => course.code), ['TST-1']);
assert.deepEqual(copy.pendingOut(reviews(review([entered, full], { seen: true }))), [], 'the student moved on');
assert.deepEqual(copy.pendingOut(reviews(review([entered, full]), ['TST-1'])), [], 'it entered later, with another section');
assert.deepEqual(copy.pendingOut(reviews(review([full], { state: 'uncertain' }))), [], 'nothing is "out" until it is known');

assert.equal(copy.outLine(item(), null, false), 'La sección 072 no entró.');
assert.equal(
  plain(copy.outLine(item({ seats: { open: 2, at: '2027-01-19T12:01:00.000Z' } }), '2027-01-19T12:03:00.000Z', true)),
  'La sección 072 tenía 2 cupos a las 8:01 a. m.; a las 8:03 a. m. MiCampus la dio por llena.'
);
assert.equal(copy.outLine(item(), null, true), 'La sección 072 se llenó: MiCampus la dio por llena.');

// ── No answer ───────────────────────────────────────────────────────────────
const lost = review([item(), item({ code: 'TST-2' })], { state: 'uncertain', note: 'No pude abrir MiCampus' });
const reading = copy.waitingWords({ kind: 'enroll', state: 'uncertain', reading: true }, lost);
assert.equal(reading.title, 'No sé si entraron');
assert.match(reading.next, /^No lo envíes otra vez todavía/);
const stuck = copy.waitingWords({ kind: 'enroll', state: 'uncertain', reading: false }, lost);
assert.equal(stuck.rest, 'No pude abrir MiCampus.');
assert.doesNotMatch(Object.values(stuck).join(' '), /Estoy leyendo/);
assert.equal(stuck.next, 'Hasta que lo lea no se envía nada más.');
assert.equal(copy.waitingWords({ kind: 'drop', state: 'uncertain', reading: true }, review([item()])).title, 'No sé si se dio de baja');

// ── The cart ────────────────────────────────────────────────────────────────
const lines = copy.cartLines({
  rows: 2,
  missing: [{ code: 'A', title: 'Álgebra', section: '071' }],
  extra: [{ code: 'B', title: 'Biología', classNbr: '9', entered: true }],
  noSection: [{ code: 'C', title: 'Cálculo' }],
});
assert.deepEqual(lines.map((line) => line.lead), ['Falta Álgebra, sección 071.', 'Sobra Biología.', 'Cálculo no tiene sección.']);
assert.match(lines[1].rest, /Ya está inscrita/);

// ── What is left ────────────────────────────────────────────────────────────
const now = new Date('2027-01-19T17:50:00.000Z');
const none = copy.finishSteps({ classesStart: null, formalizeBy: null, payment: null }, now);
assert.deepEqual(none.map((step) => step.when), ['MiCampus no me dio la fecha.', 'El monto y la fecha los ves en MiCampus.']);
assert.equal(none[1].amount, null);

// ── The record, by date ─────────────────────────────────────────────────────
const deadlines = { deleteBy: '2027-01-21', retainBy: '2027-01-28', penaltyFrom: '2027-01-29' };
const first = copy.recordStages({ deadlines, today: '2027-01-19', level: 'delete' });
assert.deepEqual(first.map((stage) => stage.here), [true, false, false]);
assert.match(first[0].text, /cambia el .*22 ene/);
assert.equal(copy.recordStages({ deadlines, today: '2027-01-21', level: 'delete' })[0].text, 'Estás aquí; cambia mañana.');
assert.equal(copy.recordStages({ deadlines, today: '2027-01-25', level: 'retain' }).length, 2, 'what passed is left out');
assert.deepEqual(copy.recordStages({ deadlines: null, today: '2027-01-19', level: 'desconocida' }), []);
assert.match(copy.recordStages({ deadlines, today: '2027-02-10', level: 'penalty' })[0].text, /no explica cuál\. Estás aquí\./);

assert.match(copy.seatLostLine(null), /^No sé cuántos/);
assert.match(copy.seatLostLine({ open: 0, full: true }), /^Quedan 0 libres: si te arrepientes/);
assert.match(copy.seatLostLine({ open: 0 }), /^Quedan 0 libres: si te arrepientes/);
assert.equal(copy.creditsLine({ before: 21, after: 17 }), 'Bajas de 21 a 17 créditos.');
assert.equal(copy.creditsLine({ before: null, after: null }), 'Bajan tus créditos.');
assert.match(copy.dropHint({ today: '2027-01-19', deadlines: null }, null), /no he leído los plazos/);

assert.equal(copy.preparedLine({ kind: 'enroll', courses: [] }), 'Quiere inscribir lo que hay en tu carrito de MiCampus.');
assert.equal(copy.preparedLine({ kind: 'drop', courses: [{ title: 'Redes' }] }), 'Quiere dar de baja Redes.');

console.log('review copy: ok');

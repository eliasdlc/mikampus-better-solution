// The rules of the Trámites screen (web/src/panel/tramites/rules.ts): the three
// truths about holds that never mix, the two about the evaluation, when the
// screen may say "no le debes ningún trámite", and the words of a date and of a
// hold. Pure, with every row invented.
import assert from 'node:assert/strict';
import {
  MICAMPUS_STUDENT_CENTER,
  blocksWords,
  closesWords,
  courseList,
  daysFigure,
  doneWords,
  evaluationsTruth,
  holdAt,
  holdLink,
  holdPathId,
  holdsTruth,
  isAllClear,
  readAtWords,
  readWhen,
  summaryLine,
} from '../web/src/panel/tramites/rules.ts';

const source = (status, lastSuccessAt = '2027-01-19T17:48:00.000Z') => ({ key: 'holds', platform: 'micampus', status, lastSuccessAt });
const hold = (index, blocks = null) => ({
  kind: 'hold',
  id: `hold:${index}`,
  title: `Retención ${index}`,
  description: null,
  blocksEnrollment: blocks,
  link: null,
  dueAt: null,
  daysLeft: null,
});
const evaluation = { kind: 'evaluation', id: 'evaluation:2027-01-22', courses: [], dueAt: '2027-01-22T23:59:00-04:00', daysLeft: 3, opensOn: null };

// ── Holds: not read, read and empty, could not be read ─────────────────────
assert.equal(holdsTruth(source('never_synced', null), 0), 'not_read', 'nunca leído no es "sin retenciones"');
assert.equal(holdsTruth(null, 0), 'not_read');
assert.equal(holdsTruth(source('ok'), 0), 'read_empty');
assert.equal(holdsTruth(source('stale'), 0), 'read_empty', 'una lectura vieja sigue siendo una lectura');
assert.equal(holdsTruth(source('ok'), 2), 'present');
assert.equal(holdsTruth(source('failing'), 0), 'failed', 'no se pudo leer no es vacío');
assert.equal(holdsTruth(source('failing'), 2), 'failed', 'una lectura fallida no borra lo que había');
assert.equal(holdsTruth(source('never_synced', null), 1), 'present', 'si hay filas guardadas se muestran');

// ── The evaluation: switched off, nothing stored, read ─────────────────────
assert.equal(evaluationsTruth({ known: true }), 'known');
assert.equal(evaluationsTruth({ known: false, reason: 'sin_verificar' }), 'gated');
assert.equal(evaluationsTruth({ known: false, reason: 'sin_lectura' }), 'unread');

// ── "Nothing pending" only with both readings in hand ──────────────────────
const sources = { holds: source('ok'), evaluations: source('ok') };
assert.equal(isAllClear({ evaluations: { known: true }, pending: [], sources }), true);
assert.equal(isAllClear({ evaluations: { known: false, reason: 'sin_verificar' }, pending: [], sources }), false, 'sin leer la evaluación no se dice que no debes nada');
assert.equal(isAllClear({ evaluations: { known: true }, pending: [], sources: { ...sources, holds: source('never_synced', null) } }), false, 'sin leer las retenciones tampoco');
assert.equal(isAllClear({ evaluations: { known: true }, pending: [], sources: { ...sources, holds: source('failing') } }), false);
assert.equal(isAllClear({ evaluations: { known: true }, pending: [evaluation], sources }), false);
assert.equal(isAllClear({ evaluations: { known: true }, pending: [hold(0)], sources }), false);

// ── Dates and counts ───────────────────────────────────────────────────────
assert.equal(daysFigure(3), '3 días');
assert.equal(daysFigure(1), '1 día');
assert.equal(daysFigure(0), 'hoy');
assert.equal(daysFigure(-2), 'cerró');
assert.equal(daysFigure(null), null, 'sin fecha no hay cifra');
assert.equal(closesWords('2027-01-22T23:59:00-04:00'), 'vie 22 ene, 11:59 p. m.');
assert.equal(closesWords(null), null);
assert.equal(courseList(['Redes I']), 'Redes I');
assert.equal(courseList(['Redes I', 'Ética profesional']), 'Redes I y Ética profesional');
assert.equal(courseList(['A', 'B', 'C']), 'A, B y C');

// ── What the screen says about what is pending ─────────────────────────────
assert.equal(summaryLine([]), 'Nada pendiente.');
assert.equal(summaryLine([evaluation]), 'Una cosa pendiente.');
assert.equal(summaryLine([evaluation, hold(0)]), '2 cosas pendientes.', 'una retención de la que no se sabe si frena no se cuenta como que frena');
assert.equal(summaryLine([evaluation, hold(0, true)]), '2 cosas pendientes; una frena tu inscripción.');
assert.equal(summaryLine([hold(0, true), hold(1, true)]), '2 cosas pendientes; 2 frenan tu inscripción.');
assert.match(blocksWords(null), /no dice si frena/, 'el portal no publica la severidad y la pantalla lo dice');
assert.equal(blocksWords(true), 'Frena tu inscripción.');
assert.equal(blocksWords(false), 'No frena tu inscripción.');

// ── A hold's link, and the hold a path names ───────────────────────────────
assert.equal(holdLink('https://micampus.pucmm.edu.do/retencion/1'), 'https://micampus.pucmm.edu.do/retencion/1');
assert.equal(holdLink(null), MICAMPUS_STUDENT_CENTER, 'sin enlace propio, el Centro del Alumnado');
assert.equal(holdLink('javascript:alert(1)'), MICAMPUS_STUDENT_CENTER, 'solo un enlace web es un enlace');
assert.equal(holdLink('not a url'), MICAMPUS_STUDENT_CENTER);
const pending = [evaluation, hold(0), hold(1)];
assert.equal(holdPathId(hold(7)), '7', 'la ruta lleva el id de la retención, no su lugar en la lista');
assert.equal(holdAt(pending, '1').title, 'Retención 1');
assert.equal(holdAt(pending, '2'), null);
assert.equal(holdAt(pending, '../1'), null);
assert.equal(holdAt(pending, undefined), null);

// ── Done and the read line ─────────────────────────────────────────────────
assert.equal(doneWords('2027-01-18T10:00:00-04:00'), 'Hecha el lun 18 ene.');
assert.match(doneWords(null), /no sé desde cuándo/);
assert.match(readWhen(source('ok'), new Date(2027, 0, 19, 14, 0)), /^hoy, \d{1,2}:48 [ap]\. m\.$/);
assert.equal(readWhen(source('never_synced', null), new Date()), null);
assert.match(readAtWords(source('ok'), new Date(2027, 0, 19, 14, 0)), /^hoy, \d{1,2}:48 [ap]\. m$/, 'sin el punto de "p. m.": la frase la cierra el bloque de estado');

console.log('✓ panel: Trámites, sus tres verdades sobre las retenciones y cuándo puede decir que no hay nada');

// The invented student's holds and professor evaluation, for the captures of
// Trámites (scripts/panel-shots.mjs). The default is the mock `tramites`: two
// evaluations to fill by Friday, January 22 and holds read and empty. Variants
// by environment, one capture run each:
//   PANEL_DEMO=retencion   one hold on top (mock `tramites-retencion`)
//   PANEL_DEMO=vacio       both evaluations done, nothing pending (mock `tramites-vacio`)
//   PANEL_DEMO=sinlectura  readers switched off, nothing stored (the first state every student sees)
// scripts/demo/dinero.mjs lifts the gate of both readers and seeds the pending
// evaluations; this file runs after it (alphabetical order) and only adjusts.
import { saveHolds } from '../../src/peoplesoft/holds.js';
import { saveEvaluations } from '../../src/peoplesoft/evaluations.js';

const variant = process.env.PANEL_DEMO ?? '';
const at = (local) => Date.parse(`${local}:00-04:00`);

export function seed({ db, user }) {
  if (variant === 'sinlectura') return;

  if (variant === 'retencion') {
    saveHolds(user, [
      {
        code: null,
        title: 'Retención de Registro: acta de nacimiento',
        description: 'Falta entregar el acta de nacimiento en Registro.',
        severity: 'unknown',
        link: null,
      },
    ]);
  } else {
    saveHolds(user, []);
  }
  db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, 'holds', 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(user);

  if (variant === 'vacio') {
    // First seen pending by an earlier reading, then done: that is how a done date exists.
    const evaluation = (classNbr, course, state, stateText) => ({
      classNbr,
      course,
      component: 'TEO',
      term: '2027-1',
      opensOn: '2027-01-11',
      closesOn: '2027-01-22',
      state,
      stateText,
    });
    const rows = (state, text) => [evaluation('1004', 'Redes I', state, text), evaluation('1002', 'Ética profesional', state, text)];
    saveEvaluations(user, rows('pending', 'Pendiente'), at('2027-01-18T10:00'));
    saveEvaluations(user, rows('done', 'Completada'), at('2027-01-19T13:48'));
  }
}

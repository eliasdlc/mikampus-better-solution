// The invented student's account and professor evaluation, for the captures
// of Dinero, Trámites and their cards (scripts/panel-shots.mjs). Same numbers
// as the mocks of round 4: two installments of RD$ 18,450 left of 2027-1, four
// payments, and two evaluations to fill by Friday, January 22.
//
// Both readers ship switched off (UNVERIFIED_SOURCES in src/syncOrchestrator.js),
// so the panel would answer `no_data`. The captures lift the gate in this
// process only, to show the screen with a reading; the app never does.
import { liftUnverifiedSources } from '../../src/syncOrchestrator.js';
import { saveAccount } from '../../src/peoplesoft/account.js';
import { saveEvaluations } from '../../src/peoplesoft/evaluations.js';

const at = (local) => Date.parse(`${local}:00-04:00`);

// PANEL_DEMO=sinlectura captures what every student sees first: both readers
// still switched off, nothing stored, so Dinero and Trámites answer `no_data`.
export const noReading = process.env.PANEL_DEMO === 'sinlectura';

export function seed({ db, user }) {
  if (noReading) return;
  liftUnverifiedSources();
  const read = at('2027-01-19T13:48');

  // Next term, and the credits of this one (five courses of 4), so the
  // estimate has its numbers. The degree path still needs the advisement.
  db.prepare("INSERT OR IGNORE INTO terms (code, label, start_date, end_date) VALUES ('3020', '2027-2', '2027-05-17', '2027-08-28')").run();
  db.prepare("UPDATE courses SET credits = 4 WHERE code LIKE 'TST-2%'").run();

  saveAccount(
    user,
    {
      charges: [
        { description: 'Cuota 2 de 3', term: '2027-1', dueOn: '2027-01-22', cents: 1845000, currency: 'DOP' },
        { description: 'Cuota 3 de 3', term: '2027-1', dueOn: '2027-02-19', cents: 1845000, currency: 'DOP' },
      ],
      chargesEmpty: false,
      payments: [
        { postedOn: '2026-12-12', description: 'Cuota 1 de 2027-1', cents: 1845000, currency: 'DOP' },
        { postedOn: '2026-09-18', description: 'Cuota 3 de 2026-3', cents: 1760000, currency: 'DOP' },
        { postedOn: '2026-08-17', description: 'Cuota 2 de 2026-3', cents: 1760000, currency: 'DOP' },
        { postedOn: '2026-07-16', description: 'Cuota 1 de 2026-3', cents: 1760000, currency: 'DOP' },
      ],
      balance: { cents: 3690000, currency: 'DOP' },
    },
    read
  );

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
  saveEvaluations(
    user,
    [evaluation('1004', 'Redes I', 'pending', 'Pendiente'), evaluation('1002', 'Ética profesional', 'pending', 'Pendiente')],
    read
  );

  for (const kind of ['account', 'evaluations']) {
    db.prepare("INSERT INTO sync_log (user_id, kind, status, started_at, finished_at) VALUES (?, ?, 'ok', '2027-01-19 17:40:00', '2027-01-19 17:48:00')").run(user, kind);
  }
}

// Agentes de IA for `npm run panel:shots`: the real permissions and the real
// record on the disposable database, with the calls of an invented agent of
// this laptop up to the mock's day (Tuesday, January 19, 2027, 1:50 p. m.).
// The mock's mail drafts have no tool yet, so the write grant here is the one
// that exists: writing in the PVA, given yesterday. No phone gets the code
// here, so the agent proposed a change and nothing was written.
import express from 'express';
import { recordAgentEvent } from '../../src/agentLog.js';
import { createAgentLogRouter, createPermissionsRouter } from '../../src/permissionsApi.js';
import { expiryFor } from '../../src/shared/permissions.ts';

const at = (day, clock) => Date.parse(`2027-01-${day}T${clock}:00-04:00`);
const READS = ['schedule', 'tasks_grades', 'mail_teams', 'curriculum_enrollment'];

export function seed({ db, user }) {
  // The log keeps 90 days counted from the real clock, and these rows are of
  // the mock's: on this disposable database, nothing prunes them.
  db.exec('DROP TRIGGER IF EXISTS agent_log_retention');
  db.prepare('DELETE FROM agent_log WHERE user_id = ?').run(user);
  db.prepare('DELETE FROM agent_grant WHERE user_id = ?').run(user);

  const grant = db.prepare('INSERT INTO agent_grant (user_id, connection, area, granted_at, expires_at) VALUES (?, ?, ?, ?, ?)');
  for (const connection of ['laptop', 'connector']) for (const area of READS) grant.run(user, connection, area, at(11, '09:00'), null);
  const given = at(18, '10:00');
  grant.run(user, 'laptop', 'pva_write', given, expiryFor('pva_write', given));

  const log = (row, now) => recordAgentEvent(user, { connection: 'laptop', ...row }, { now });
  const call = (tool, area, now, extra = {}) => log({ what: 'call', tool, area, outcome: 'allowed', ...extra }, now);
  call('get_schedule', 'schedule', at(16, '10:12'));
  call('get_pva_due', 'tasks_grades', at(16, '10:13'));
  call('get_degree_progress', 'curriculum_enrollment', at(17, '18:05'));
  call('suggest_load', 'curriculum_enrollment', at(17, '18:06'));
  log({ what: 'granted', area: 'pva_write', outcome: 'done', actor: 'app' }, given);
  call('propose_action', 'micampus_write', at(18, '20:10'), { action: 'enroll_from_cart', phase: 'prepare', outcome: 'refused', reason: 'missing' });
  call('get_schedule', 'schedule', at(19, '07:30'));
  call('get_academics', 'tasks_grades', at(19, '09:18'));
  call('propose_action', 'pva_write', at(19, '09:20'), { action: 'pva_save_submission', phase: 'prepare' });
  call('get_pva_due', 'tasks_grades', at(19, '13:32'));
}

// Mounted under /api by panel-shots, before the one of ajustes.mjs.
export function router({ clock }) {
  const routes = express.Router();
  routes.use('/agentes/permisos', createPermissionsRouter({ clock }));
  routes.use('/agentes/registro', createAgentLogRouter({ clock }));
  return routes;
}

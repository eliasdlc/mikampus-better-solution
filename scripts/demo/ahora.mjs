// What Ahora, Hoy and Cambios need on top of base.mjs: the older changes of the
// week, and the state of Ahora. Nothing here is a real person or record.
//
//   PANEL_DEMO_AHORA=curso  npm run panel:shots -- /     a task in progress since 1:38 p. m.
//   PANEL_DEMO_AHORA=listo  npm run panel:shots -- /     a task marked Listo (38 min) and the next one
//   (unset)                                              the task waiting to start
//
// The router is the real src/panelFocus.js, so Empezar, Listo and Deshacer work
// when the page is served with `panel-shots --serve`.
import express from 'express';
import { createPanelFocusRouter } from '../../src/panelFocus.js';
import { seconds } from './base.mjs';

const at = (local) => Date.parse(`${local}:00-04:00`);

export function seed({ db, user }) {
  const item = (name) => db.prepare('SELECT item_id AS id FROM pva_grade_item WHERE itemname = ?').get(name).id;

  // Before yesterday: they sit in "Antes, esta semana".
  db.prepare("INSERT INTO pva_grade_change (item_id, kind, new_raw_src, detected_at) VALUES (?, 'published', '14', ?)").run(
    item('Ensayo 1'),
    seconds('2027-01-14T10:00')
  );
  db.prepare(
    `INSERT INTO pva_alert (user_id, kind, source, subject_key, course_id, title, occurred_at, created_at)
     VALUES (?, 'tarea_nueva', 'diff', 'assign:804', 504, 'Informe de laboratorio 1', ?, ?)`
  ).run(user, seconds('2027-01-17T10:00'), seconds('2027-01-17T10:00'));
  db.prepare(
    `INSERT INTO panel_change (user_id, kind, platform, subject_key, label, course_id, before_value, after_value, detected_at)
     VALUES (?, 'hold_added', 'micampus', 'hold:DOC', 'Documento pendiente', NULL, NULL, 'Documento pendiente (info)', ?)`
  ).run(user, at('2027-01-15T09:30'));

  // Ahora: the ids are the calendar events of base.mjs (assignment id + 8200).
  const state = process.env.PANEL_DEMO_AHORA;
  const insert = db.prepare('INSERT INTO panel_focus (user_id, task_key, title, course_label, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?)');
  if (state === 'curso') {
    insert.run(user, 'event:9002', 'Taller 3 de Bases de datos II', 'Bases de datos II', at('2027-01-19T13:38'), null);
  } else if (state === 'listo') {
    insert.run(user, 'event:9004', 'Informe de laboratorio 1 de Redes I', 'Redes I', at('2027-01-19T13:12'), at('2027-01-19T13:50'));
  }

  // The PVA gives each activity a link: an invented host, so the key has one to open.
  db.prepare("UPDATE pva_calendar_event SET module_url = 'https://pva.example.test/mod/assign/view.php?id=' || cmid").run();
}

export function router({ clock }) {
  const api = express.Router();
  api.use('/panel', createPanelFocusRouter({ clock }));
  return api;
}

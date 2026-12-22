// What Ahora remembers between reloads: the task the student started and the
// ones marked "Listo" today. It is only a mark inside mikampus (panel_focus):
// "Listo" never submits anything and nothing here reaches the PVA or MiCampus.
//
// Mounted under /api/panel in src/server.js, after localRequestGuard and
// authMiddleware, so loopback, Origin, session and CSRF cover every route.
import express from 'express';
import { db } from './db.js';
import { MINUTE, localDayKey, startOfLocalDay, toLocalIso } from './shared/panel/time.ts';

const TASK_KEY = /^[a-z]+:[A-Za-z0-9:_-]{1,60}$/;
const MAX_TITLE = 200;
const MAX_LABEL = 120;

// Text from the platforms is data: keep it as text, without control characters.
const clean = (value) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

function parseTask(body) {
  const { taskKey, title, courseLabel } = body ?? {};
  if (typeof taskKey !== 'string' || !TASK_KEY.test(taskKey)) return { error: 'Falta la tarea que empiezas' };
  if (typeof title !== 'string' || !clean(title) || title.length > MAX_TITLE) return { error: 'La tarea necesita un título' };
  if (courseLabel !== undefined && courseLabel !== null && (typeof courseLabel !== 'string' || courseLabel.length > MAX_LABEL)) {
    return { error: 'La materia no es válida' };
  }
  return { taskKey, title: clean(title), courseLabel: courseLabel ? clean(courseLabel) || null : null };
}

const minutesBetween = (from, to) => Math.max(0, Math.round((to - from) / MINUTE));

function readState(userId, now) {
  const active = db.prepare('SELECT * FROM panel_focus WHERE user_id = ? AND finished_at IS NULL').get(userId);
  const done = db
    .prepare('SELECT * FROM panel_focus WHERE user_id = ? AND finished_at >= ? ORDER BY finished_at, focus_id')
    .all(userId, startOfLocalDay(now));
  return {
    generatedAt: toLocalIso(now),
    today: localDayKey(now),
    active: active
      ? {
          id: active.focus_id,
          taskKey: active.task_key,
          title: active.title,
          courseLabel: active.course_label,
          startedAt: toLocalIso(active.started_at),
          elapsedMinutes: minutesBetween(active.started_at, now),
        }
      : null,
    doneToday: done.map((row) => ({
      id: row.focus_id,
      taskKey: row.task_key,
      title: row.title,
      courseLabel: row.course_label,
      startedAt: toLocalIso(row.started_at),
      finishedAt: toLocalIso(row.finished_at),
      // A task finished in under 30 seconds still took a minute: "0 min" reads as a bug.
      minutes: Math.max(1, minutesBetween(row.started_at, row.finished_at)),
    })),
  };
}

/** `clock` is a parameter so tests set the time; the app uses the real one. */
export function createPanelFocusRouter({ clock = () => Date.now() } = {}) {
  const router = express.Router();
  const handle = (fn) => (req, res) => {
    try {
      fn(req, res);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  };

  router.get(
    '/ahora',
    handle((req, res) => res.json(readState(req.userId, clock())))
  );

  // Starting another task leaves the one in progress: there is only one.
  router.post(
    '/ahora/empezar',
    handle((req, res) => {
      const task = parseTask(req.body);
      if (task.error) return res.status(400).json({ error: task.error });
      const now = clock();
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM panel_focus WHERE user_id = ? AND finished_at IS NULL').run(req.userId);
        db.prepare('INSERT INTO panel_focus (user_id, task_key, title, course_label, started_at) VALUES (?, ?, ?, ?, ?)').run(
          req.userId,
          task.taskKey,
          task.title,
          task.courseLabel,
          now
        );
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      res.json(readState(req.userId, now));
    })
  );

  router.post(
    '/ahora/listo',
    handle((req, res) => {
      const now = clock();
      const result = db.prepare('UPDATE panel_focus SET finished_at = ? WHERE user_id = ? AND finished_at IS NULL').run(now, req.userId);
      if (result.changes === 0) return res.status(409).json({ error: 'No hay nada en curso que marcar' });
      res.json(readState(req.userId, now));
    })
  );

  // Undo the last step: a finish goes back to in progress, a start goes back to
  // nothing. Only today's: yesterday's mark is history.
  router.post(
    '/ahora/deshacer',
    handle((req, res) => {
      const now = clock();
      const last = db.prepare('SELECT * FROM panel_focus WHERE user_id = ? ORDER BY focus_id DESC LIMIT 1').get(req.userId);
      if (!last) return res.status(409).json({ error: 'No hay nada que deshacer' });
      if (last.finished_at === null) {
        db.prepare('DELETE FROM panel_focus WHERE focus_id = ?').run(last.focus_id);
      } else if (last.finished_at >= startOfLocalDay(now)) {
        db.prepare('UPDATE panel_focus SET finished_at = NULL WHERE focus_id = ?').run(last.focus_id);
      } else {
        return res.status(409).json({ error: 'No hay nada que deshacer' });
      }
      res.json(readState(req.userId, now));
    })
  );

  return router;
}

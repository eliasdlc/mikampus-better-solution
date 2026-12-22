// The Avisos page: the hour and the two switches, the last digest that went out
// (or what it would say now, said as such) and whether each of the three
// notices apart can warn yet. Mounted under /api/avisos in src/server.js, after
// localRequestGuard and authMiddleware. It reads the database, never a platform.
import express from 'express';
import { toLocalIso } from './shared/panel/time.ts';
import { createPanelRouter } from './panelApi.js';
import { apartInputs, avisoSettings, composeDigest, lastDigest, readPanel, setAvisoSettings } from './digest.js';

async function avisosView(userId, now) {
  const router = createPanelRouter({ clock: () => now });
  const last = lastDigest();
  const digest = last
    ? { state: 'sent', day: last.day, sentAt: last.sentAt, title: last.title, lines: last.lines }
    : { state: 'preview', sentAt: null, ...(await composeDigest(userId, { now, router })) };
  const inputs = apartInputs(await readPanel(router, '/hoy', userId));
  return {
    generatedAt: toLocalIso(now),
    settings: avisoSettings(),
    digest: { state: digest.state, day: digest.day, sentAt: digest.sentAt, title: digest.title, lines: digest.lines },
    apart: {
      // How many attempts a quiz has is not in the database: it cannot warn yet.
      quiz: { known: false },
      payment: inputs.payment.dueAt === null ? { known: false } : { known: true, dueAt: toLocalIso(inputs.payment.dueAt) },
      appointment: inputs.appointment === null ? { known: false } : { known: true, startsAt: inputs.appointment.startsAt },
    },
  };
}

/** `clock` is a parameter so tests set the time; the app uses the real one. */
export function createDigestRouter({ clock = () => Date.now() } = {}) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    try {
      res.json(await avisosView(req.userId, clock()));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/', async (req, res) => {
    const body = req.body ?? {};
    const allowed = ['time', 'digestEnabled', 'apartEnabled'];
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some((key) => !allowed.includes(key))) {
      return res.status(400).json({ error: 'Solo se cambian la hora, el resumen y los avisos aparte' });
    }
    if (['digestEnabled', 'apartEnabled'].some((key) => key in body && typeof body[key] !== 'boolean')) {
      return res.status(400).json({ error: 'Encender o apagar va como true o false' });
    }
    try {
      setAvisoSettings(body);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    try {
      res.json(await avisosView(req.userId, clock()));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

// Avisos for `npm run panel:shots`: the real /api/avisos on the invented
// student of base.mjs, with the digest that went out at 7:00 a. m. of the
// mock's day (built by the agent's own tick, so its words are the real ones),
// a class reminder on and one external channel. Nothing is sent: the tick's
// emit is a no-op and MIKAMPUS_SILENT is set.
import express from 'express';
import { createDigestRouter } from '../../src/digestApi.js';
import { runDigestTick } from '../../src/digest.js';
import { NOW } from './base.mjs';

const USER = 1;
const at = (local) => Date.parse(`${local}:00-04:00`);

export const api = {
  '/api/class-reminders': {
    enabled: true,
    leadMinutes: 20,
    next: { title: 'Ética profesional', room: 'A2-204', start: '16:00', minutesAway: 130, willNotify: true },
  },
  '/api/notifications/channels': {
    channels: [
      {
        id: 1,
        kind: 'ntfy',
        label: 'ntfy (self-hosted o público)',
        destination: 'https://ntfy.example.invalid/mikampus-prueba',
        enabled: true,
        external: true,
        dependency: 'Un servidor ntfy. Si usas ntfy.sh, el mensaje pasa por un servicio de terceros.',
        lastTestAt: null,
        lastError: null,
      },
    ],
    adapters: [],
  },
};

export function router({ clock }) {
  const morning = at(`${NOW.slice(0, 10)}T07:00`);
  const sent = runDigestTick(USER, { now: morning, emit: () => {} }).catch((err) => console.warn(`[demo avisos] ${err.message}`));
  const app = express.Router();
  app.use('/avisos', async (req, res, next) => {
    await sent;
    next();
  });
  app.use('/avisos', createDigestRouter({ clock }));
  return app;
}

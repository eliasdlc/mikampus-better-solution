// The demo of Inscripción (scripts/demo/inscripcion.mjs), every moment of it: a
// child process seeds it, sends what the student would, and reports. MiCampus
// is in memory: opening a browser or a connection fails the child, and the real
// portal answers that it is closed in this process.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const self = fileURLToPath(import.meta.url);
const EXPECTED = {
  entran: ['done', 5],
  llena: ['done', 4],
  'sin-respuesta': ['uncertain', 0],
  cambio: ['stopped', 0],
  carrito: ['sin revisión', 0],
  vencida: ['expired', 0],
  preparada: ['done', 5],
  parcial: ['ya enviada', 4],
  incierta: ['ya enviada', 0],
  atascada: ['ya enviada', 0],
  espera: ['ya enviada', 4],
  lista: ['ya enviada', 5],
};

if (!process.env.MIKAMPUS_DEMO_CHILD) {
  const moments = Object.keys(EXPECTED);
  const results = await Promise.all(
    moments.map(async (moment) => {
      const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-demo-'));
      try {
        const env = { ...process.env, MIKAMPUS_DEMO_CHILD: '1', MIKAMPUS_DEMO_INSCRIPCION: moment, MIKAMPUS_DATA_DIR: dir, MIKAMPUS_DB: path.join(dir, 'demo.db'), MIKAMPUS_SILENT: '1' };
        return JSON.parse((await run(process.execPath, [self], { env })).stdout.trim().split('\n').at(-1));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    })
  );
  assert.deepEqual(Object.fromEntries(moments.map((moment, i) => [moment, results[i]])), EXPECTED);
  console.log('panel inscripción demo: ok');
} else {
  // No connection leaves: only the demo's own server, on this machine.
  const net = await import('node:net');
  const { connect } = net.Socket.prototype;
  net.Socket.prototype.connect = function guarded(...args) {
    const { host, path: pipe } = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (pipe || !['127.0.0.1', 'localhost'].includes(host)) throw new Error(`the demo opened a connection to ${host ?? pipe}`);
    return connect.apply(this, args);
  };

  const opened = [];
  const { chromium } = await import('playwright');
  for (const name of ['launch', 'launchPersistentContext', 'connect', 'connectOverCDP']) {
    chromium[name] = async () => {
      opened.push(name);
      throw new Error('the demo opened a browser');
    };
  }

  const express = (await import('express')).default;
  const { db } = await import('../src/db.js');
  const base = await import('./demo/base.mjs');
  const demo = await import('./demo/inscripcion.mjs');
  base.seed({ db, user: 1 });
  demo.seed({ db, user: 1 });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.userId = 1;
    next();
  });
  app.use('/api', demo.router({ clock: () => Date.parse(`${base.NOW}:00-04:00`) }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const call = async (method, route, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return res.json();
  };
  const at = '/panel/inscripcion/revision';
  const before = await call('GET', at);
  let state = 'ya enviada';
  if (!before.review) {
    const { review } = await call('POST', at, {});
    if (!review) state = 'sin revisión';
    else {
      if (process.env.MIKAMPUS_DEMO_INSCRIPCION === 'vencida') await new Promise((resolve) => setTimeout(resolve, review.expiresInMs + 20));
      const sent = await call('POST', '/enroll', { reviewId: review.id });
      state = sent.review?.state ?? sent.code;
    }
  }
  const after = await call('GET', at);

  // The real one, asked on purpose: closed, before any browser.
  const { enrollmentPortal } = await import('../src/enrollments.js');
  for (const [name, ask] of Object.entries(enrollmentPortal)) await assert.rejects(ask(1, { code: '3020' }, []), /todo es simulado/, name);
  assert.deepEqual(opened, []);
  console.log(JSON.stringify([state, after.enrolled.courses.length]));
  process.exit(0);
}

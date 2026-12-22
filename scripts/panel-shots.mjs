// Captures the Panel with the invented student of the mocks, at the three
// widths and in both themes, so a screen can be laid next to its mock.
//
//   npm run build && node scripts/panel-shots.mjs /hoy /notas
//   node scripts/panel-shots.mjs /hoy --sizes 390 --themes light --out /tmp/shots
//   node scripts/panel-shots.mjs --serve        a URL to click through instead
//   --full captures the whole page, --scale 2 doubles the pixels
//
// It never loads src/server.js: that starts the sync loop, which would try to
// log into the real portals with the invented credential. It mounts only the
// panel API on a disposable database, and the browser cannot leave the machine.
//
// Data: every scripts/demo/*.mjs may export
//   seed({ db, user })   rows, after base.mjs (alphabetical order)
//   api                  { '/api/path': body } for routes outside /api/panel
//   router({ clock })    an Express router mounted on /api, for real handlers
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { defaultDataDir } from '../src/paths.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sizes: { type: 'string', default: '390,834,1440' },
    themes: { type: 'string', default: 'light,dark' },
    out: { type: 'string', default: path.join(tmpdir(), 'mikampus-panel-shots') },
    full: { type: 'boolean', default: false },
    scale: { type: 'string', default: '1' },
    serve: { type: 'boolean', default: false },
  },
});
const pages = positionals.length ? positionals : ['/', '/hoy', '/notas', '/carrera'];

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'public', 'dist');
if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('Run npm run build first: the captures are of the built app.');
  process.exit(1);
}

const installed = path.join(defaultDataDir(process.platform, { ...process.env, MIKAMPUS_DATA_DIR: '' }), 'browsers');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(installed)) process.env.PLAYWRIGHT_BROWSERS_PATH = installed;

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-demo-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'demo.db');
process.env.MIKAMPUS_CREDENTIALS_FILE = path.join(dir, 'credenciales.env');
process.env.MIKAMPUS_KEYCHAIN = 'off';
process.env.MIKAMPUS_SILENT = '1';

const USER = 1;
const express = (await import('express')).default;
const { db } = await import('../src/db.js');
const auth = await import('../src/auth.js');
const { writeCredential } = await import('../src/credentialStore.js');
const { createPanelRouter } = await import('../src/panelApi.js');
const { NOW } = await import('./demo/base.mjs');
const now = Date.parse(`${NOW}:00-04:00`);
const clock = () => now;

writeCredential({ username: 'estudiante.prueba', password: 'no-es-real' });
const session = auth.createSession(USER);

const app = express();
app.use(express.json());
app.get('/api/auth/me', (req, res) =>
  res.json({ mode: 'local', user: { id: USER, username: 'estudiante.prueba' }, csrfToken: session.csrfToken })
);
app.use('/api', auth.localRequestGuard, auth.authMiddleware);
app.use('/api/panel', createPanelRouter({ clock }));

const names = (await readdir(path.join(here, 'demo'))).filter((name) => name.endsWith('.mjs') && name !== 'base.mjs').sort();
for (const name of ['base.mjs', ...names]) {
  const part = await import(`./demo/${name}`);
  part.seed?.({ db, user: USER });
  if (part.router) app.use('/api', part.router({ clock }));
  for (const [route, body] of Object.entries(part.api ?? {})) app.get(route, (req, res) => res.json(body));
}
app.use('/api', (req, res) => res.status(404).json({ error: `Sin datos de prueba para ${req.originalUrl}` }));
app.use(express.static(dist, { index: false }));
app.get('*', (req, res) => {
  res.setHeader('Set-Cookie', `${auth.SESSION_COOKIE}=${session.token}; Path=/; HttpOnly; SameSite=Strict`);
  res.sendFile(path.join(dist, 'index.html'));
});

const server = await new Promise((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const base = `http://127.0.0.1:${server.address().port}`;
const close = async () => {
  server.close();
  server.closeAllConnections();
  await rm(dir, { recursive: true, force: true });
};

// Runs in the page.
const hasContent = () => {
  const main = document.querySelector('main#contenido'); // not the "Abriendo mikampus" one
  if (!main || main.querySelector('[role=status][aria-label^="Cargando"]')) return false;
  const header = main.querySelector('header')?.innerText ?? '';
  return main.innerText.trim().length > header.trim().length;
};

if (values.serve) {
  console.log(`${base}  (invented data, Ctrl+C to stop)`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => close().then(() => process.exit(0)));
} else {
  const { chromium } = await import('playwright');
  await mkdir(values.out, { recursive: true });
  const heights = { 390: 844, 834: 1112, 1440: 900 };
  const problems = [];
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of values.sizes.split(',').map(Number)) {
      for (const theme of values.themes.split(',')) {
        const context = await browser.newContext({
          viewport: { width, height: heights[width] ?? 900 },
          colorScheme: theme,
          deviceScaleFactor: Number(values.scale),
          locale: 'es-DO',
          timezoneId: 'America/Santo_Domingo',
          serviceWorkers: 'block',
        });
        await context.addInitScript((value) => localStorage.setItem('mikampus-theme', value), theme);
        await context.route((url) => url.origin !== base, (route) => route.abort());
        const page = await context.newPage();
        await page.clock.setFixedTime(now);
        for (const route of pages) {
          const name = `${route === '/' ? 'ahora' : route.slice(1).replace(/\W+/g, '-')}-${width}-${theme}.png`;
          const errors = [];
          const onError = (error) => errors.push(error.message);
          page.on('pageerror', onError);
          await page.goto(base + route, { waitUntil: 'networkidle' });
          await page.evaluate(() => document.fonts.ready);
          // A quiet network is not a loaded page: on a busy machine the capture came
          // out empty and passed for good. Loaded means text under the header, no skeleton.
          const deadline = Date.now() + 15_000;
          let shown = false;
          while (!(shown = await page.evaluate(hasContent)) && Date.now() < deadline) await sleep(50);
          if (!shown) problems.push(`${name}: never showed its content`);
          await page.screenshot({ path: path.join(values.out, name), fullPage: values.full, animations: 'disabled' });
          page.off('pageerror', onError);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (overflow > 0) problems.push(`${name}: ${overflow} px wider than the screen`);
          for (const message of errors) problems.push(`${name}: ${message}`);
          console.log(path.join(values.out, name));
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await close();
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
  }
}

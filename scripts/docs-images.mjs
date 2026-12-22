// Draws the images of README.md from the running app, with the invented student
// of scripts/demo. Run it when a screen changes:
//
//   npm run docs:images
//
// panel-shots.mjs takes the captures at twice the size; Chromium then rounds
// their corners and writes them as webp in docs/images.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const out = path.join(root, 'docs', 'images');
const shots = await mkdtemp(path.join(tmpdir(), 'mikampus-docs-images-'));

const SCREENS = [
  { route: '/hoy', shot: 'hoy', image: 'hoy' },
  { route: '/notas', shot: 'notas', image: 'notas' },
  { route: '/carrera', shot: 'carrera', image: 'carrera' },
  { route: '/inscripcion', shot: 'inscripcion', image: 'inscripcion' },
  { route: '/ajustes/agentes', shot: 'ajustes-agentes', image: 'agentes' },
];

const run = spawnSync(
  process.execPath,
  [path.join(here, 'panel-shots.mjs'), '/', ...SCREENS.map((screen) => screen.route), '--sizes', '390,1440', '--scale', '2', '--out', shots],
  { stdio: 'inherit', env: process.env }
);
if (run.status !== 0) process.exit(run.status ?? 1);

if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const { defaultDataDir } = await import('../src/paths.js');
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(defaultDataDir(process.platform, { ...process.env, MIKAMPUS_DATA_DIR: '' }), 'browsers');
}
const { chromium } = await import('playwright');
const { browserLaunchOptions } = await import('../src/browser.js');
const browser = await chromium.launch(await browserLaunchOptions());
const page = await browser.newPage();

const load = async (name) => `data:image/png;base64,${(await readFile(path.join(shots, `${name}.png`))).toString('base64')}`;

/** Places the captures on a transparent canvas, each with round corners and a hairline. */
async function draw(file, { width, height, items }) {
  const url = await page.evaluate(
    async ({ width, height, items }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      for (const { src, x, y, w, radius, ring, line } of items) {
        const image = new Image();
        image.src = src;
        await image.decode();
        const h = (image.height / image.width) * w;
        const shape = (grow) => {
          ctx.beginPath();
          ctx.roundRect(x - grow, y - grow, w + grow * 2, h + grow * 2, radius + grow);
        };
        if (ring) {
          shape(ring.size);
          ctx.fillStyle = ring.color;
          ctx.fill();
        }
        ctx.save();
        shape(0);
        ctx.clip();
        ctx.drawImage(image, x, y, w, h);
        ctx.restore();
        shape(-0.75);
        ctx.strokeStyle = line;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      return canvas.toDataURL('image/webp', 0.86);
    },
    { width, height, items }
  );
  await writeFile(path.join(out, file), Buffer.from(url.split(',')[1], 'base64'));
  console.log(`docs/images/${file}`);
}

const LINE = { light: 'rgba(20, 20, 18, 0.16)', dark: 'rgba(255, 255, 255, 0.18)' };

await mkdir(out, { recursive: true });
for (const [theme, file] of [
  ['light', 'portada-claro.webp'],
  ['dark', 'portada-oscuro.webp'],
]) {
  // The phone wears the other theme's edge, so it reads as an object on top.
  const ring = { size: 12, color: theme === 'light' ? '#1b1a18' : '#4a4844' };
  await draw(file, {
    width: 2000,
    height: 1200,
    items: [
      { src: await load(`ahora-1440-${theme}`), x: 0, y: 0, w: 1840, radius: 28, line: LINE[theme] },
      { src: await load(`ahora-390-${theme}`), x: 1536, y: 238, w: 440, radius: 52, line: LINE[theme], ring },
    ],
  });
}
for (const { shot, image } of SCREENS) {
  await draw(`${image}.webp`, {
    width: 1440,
    height: 900,
    items: [{ src: await load(`${shot}-1440-light`), x: 0, y: 0, w: 1440, radius: 20, line: LINE.light }],
  });
}
await browser.close();
await rm(shots, { recursive: true, force: true });

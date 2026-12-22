// Draws the icons of the installed app from the design system (DESIGN.md): the
// same Archivo and the same ink the screens use, read from web/public/fonts.
//
//   node scripts/make-icons.mjs
//
// Run it only when the icon changes; the result lives in web/public/
// and, with rounded corners for the README, in docs/images/icono.png.
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const OUT = 'web/public';
// 192 y 512 son los dos tamaños que Chrome exige para considerar instalable una
// app; 180 es el apple-touch-icon de iOS.
const ICONS = [
  { file: `${OUT}/icon-192.png`, size: 192 },
  { file: `${OUT}/icon-512.png`, size: 512 },
  { file: `${OUT}/apple-touch-icon.png`, size: 180 },
  // GitHub strips CSS from a README, so its corners are cut in the image.
  { file: 'docs/images/icono.png', size: 256, rounded: true },
];

// maskable: Android recorta el icono a la forma del launcher (círculo, squircle)
// y solo respeta el 80% central. La "m" va chica y centrada a propósito, o el
// recorte se la come.
const html = ({ size, rounded = false }) => `
<!doctype html>
<meta charset="utf-8">
<style>
  @font-face {
    font-family: Archivo;
    src: url(data:font/woff2;base64,${readFileSync('web/public/fonts/archivo.woff2', 'base64')}) format('woff2');
    font-weight: 100 900;
    font-stretch: 62% 125%;
  }
  html, body { margin: 0; }
  .icon {
    width: ${size}px;
    height: ${size}px;
    display: grid;
    place-items: center;
    background: #1c1b1a;
    border-radius: ${rounded ? '22%' : '0'};
    color: #faf9f7;
    font-family: Archivo, sans-serif;
    font-weight: 800;
    font-stretch: 125%;
    font-size: ${size * 0.36}px;
    letter-spacing: -0.04em;
  }
</style>
<div class="icon">mk</div>
`;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const icon of ICONS) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
    await page.setContent(html(icon));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: icon.file, omitBackground: Boolean(icon.rounded) });
    await page.close();
    console.log(`✓ ${icon.file}`);
  }
} finally {
  await browser.close();
}

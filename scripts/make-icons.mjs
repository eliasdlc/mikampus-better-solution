// Draws the icons of the installed app from the design system (DESIGN.md): the
// same Archivo and the same ink the screens use, read from web/public/fonts.
//
//   node scripts/make-icons.mjs
//
// Run it only when the icon changes; the result lives in web/public/.
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const OUT = 'web/public';
// 192 y 512 son los dos tamaños que Chrome exige para considerar instalable una
// app; 180 es el apple-touch-icon de iOS.
const SIZES = [192, 512, 180];

// maskable: Android recorta el icono a la forma del launcher (círculo, squircle)
// y solo respeta el 80% central. La "m" va chica y centrada a propósito, o el
// recorte se la come.
const html = (size) => `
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
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(html(size));
    await page.evaluate(() => document.fonts.ready);
    const name = size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`;
    await page.screenshot({ path: `${OUT}/${name}`, omitBackground: false });
    await page.close();
    console.log(`✓ ${OUT}/${name}`);
  }
} finally {
  await browser.close();
}

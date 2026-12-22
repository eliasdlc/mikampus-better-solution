// What src/enrollments.js reads from MiCampus around a send: the classes of the
// schedule with their status, and the seats. Synthetic pages with the ids of
// View My Classes and of the cart, served by this test: nothing leaves the
// machine.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-enrolled-now-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';
process.env.MIKAMPUS_PORTAL_SEALED = '1';

const { browserLaunchOptions } = await import('../src/browser.js');
const { db } = await import('../src/db.js');
const { classesNow, seatsSince } = await import('../src/enrollments.js');
const { CART_URL, MANAGE_CLASSES_START_URL, VIEW_MY_CLASSES_URL } = await import('../src/peoplesoft/constants.js');

const TERM = { code: '1930', label: 'Enero de 2027' };
const course = (i, header, status, component) => `<div id="win0divSSR_SBJCT_LVL1_row$${i}">
  <a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$${i}">${header}</a>
  <span id="DERIVED_SSR_FL_SSR_DRV_STAT$392$$${i}">${status}</span>
  <span id="STDNT_ENRL_SSV1_UNT_TAKEN$${i}">4.00</span>
  <a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$${i}">${component}</a>
  <a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$${i + 20}">${component}</a>
</div>`;
const schedule = (...courses) => `<!DOCTYPE html><body><input id="ICStateNum"><span id="TERM_VAL_TBL_DESCR">${TERM.label}</span>
  <input type="radio" checked id="DERIVED_SSR_FL_SSR_VW_CLSCHD_OPT">${courses.map((one, i) => course(i, ...one)).join('')}</body>`;
// A term with nothing enrolled is not listed: the page stays in another one.
const OTHER_TERM = schedule().replace(TERM.label, 'Abril de 2026');
const cartHtml = await readFile(new URL('../fixtures/recon-cart-phase85-step1.html', import.meta.url), 'utf8');
const CART = `<i hidden>${cartHtml.match(/STRM:"\d+"/)[0]}</i>${cartHtml.replace(/<script[\s\S]*?<\/script>/gi, '')}`;
// The first enrolled row waits; the legend of the page keeps its own icons.
const firstRow = CART.indexOf('id="trSTDNT_ENRL_SSVW$0_row1"');
assert.ok(firstRow > 0);
const WAITING_CART = CART.slice(0, firstRow) + CART.slice(firstRow).replace('PS_CS_STATUS_SUCCESS_ICN', 'PS_CS_STATUS_WAITLIST_ICN');

const browser = await chromium.launch(await browserLaunchOptions());

async function readWith(classes, cart = '<body></body>') {
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    const url = route.request().url();
    const html = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    if (url === MANAGE_CLASSES_START_URL) return html('<body></body>');
    if (url === VIEW_MY_CLASSES_URL) return html(classes);
    if (url === CART_URL) return html(cart);
    return route.abort();
  });
  const page = await context.newPage();
  const fast = new Proxy(page, {
    get(target, key) {
      // The pages come from memory: what the real one waits for is their load.
      if (key === 'waitForTimeout') return () => target.waitForLoadState('load').then(() => target.waitForTimeout(40));
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  try {
    return await classesNow(fast, { userId: 1, term: TERM });
  } finally {
    await context.close();
  }
}

try {
  const [mixed, unread, fromCart, nowhere] = await Promise.all([
    readWith(schedule(
      ['ICC ICC303 Program. Paralela', 'Enrolled', 'Lecture - 5822'],
      ['ICC ICC321 Redes', 'Waiting', 'Lecture - 5227'],
      ['ICC ICC451 Bases', 'Dropped', 'Lecture - 5234']
    )),
    readWith(schedule(
      ['ICC ICC303 Program. Paralela', 'Enrolled', 'Lecture - 5822'],
      ['Materia sin código', 'Enrolled', 'Lecture - 5227'],
      ['ICC ICC451 Bases', '', 'Lecture - 5234'],
      ['ICC ICC471 Proyecto', 'Enrolled', '']
    )),
    readWith(OTHER_TERM, WAITING_CART),
    readWith(OTHER_TERM).catch((error) => error),
  ]);

  assert.deepEqual(mixed, { classes: [{ classNbr: '5822', status: 'enrolled' }, { classNbr: '5227', status: 'waitlisted' }], unread: [] });
  assert.deepEqual(unread.classes, [{ classNbr: '5822', status: 'enrolled' }]);
  assert.equal(unread.unread.length, 3, 'a header, a status and a class number that cannot be read are said, not dropped');
  assert.deepEqual(fromCart, { classes: [{ classNbr: '5225', status: 'waitlisted' }, { classNbr: '5226', status: 'enrolled' }], unread: [] }, 'the cart page tells them apart by the icon');
  assert.ok(nowhere instanceof Error, 'not knowing is not "nothing enrolled"');

  // ── Seats: only what this reading captured ───────────────────────────────
  const courseId = db.prepare("INSERT INTO courses (code, subject, catalog_nbr, title) VALUES ('TST-900', 'TST', '900', 'Prueba')").run().lastInsertRowid;
  const section = db.prepare("INSERT INTO sections (course_id, term, class_nbr, section) VALUES (?, '1930', ?, ?)");
  const snap = db.prepare('INSERT INTO seats_snapshot (section_id, status, seats_open, seats_cap, captured_at) VALUES (?, ?, ?, 30, ?)');
  const since = Date.parse('2027-01-19T12:00:00.400Z');
  snap.run(section.run(courseId, '900', '071').lastInsertRowid, 'open', 9, '2027-01-19 11:59:59');
  snap.run(section.run(courseId, '901', '072').lastInsertRowid, 'closed', 4, '2027-01-19 12:00:00');
  const seats = seatsSince(TERM.code, 'TST-900', since);
  assert.deepEqual(Object.keys(seats), ['901'], 'a section this reading did not bring has no seats, not the old ones');
  assert.deepEqual([seats[901].open, seats[901].full], [4, true]);
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ lo inscrito se lee con su estado y los cupos son de esta lectura');

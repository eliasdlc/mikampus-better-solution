// The final click of MiCampus never happens unless the page lists exactly what
// the student reviewed. PeopleSoft submits the whole cart, so anything extra,
// missing or changed on the page stops the send, with the difference in words.
//
// The real enroll.js and dropClass.js run here against the recorded pages of
// fixtures/, served by this test: every request is answered locally and nothing
// leaves the machine. A click on the final button is counted by the page.
//
// The pages after the click were never recorded (only a real enrollment shows
// them), so the answers below are built by hand on the ids the code reads.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-final-click-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { browserLaunchOptions } = await import('../src/browser.js');
const { enrollFromCart } = await import('../src/peoplesoft/enroll.js');
const { dropClass } = await import('../src/peoplesoft/dropClass.js');
const { CART_URL, DROP_URL } = await import('../src/peoplesoft/constants.js');

// Without PeopleSoft's own scripts, which only cost time here; the term the code
// reads lives in one of them, so it stays.
const fixture = async (name) => {
  const html = await readFile(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
  return `<i hidden>${html.match(/STRM:"\d+"/)[0]}</i>${html.replace(/<script[\s\S]*?<\/script>/gi, '')}`;
};
const CART = await fixture('recon-cart-phase85-step1.html');
const CONFIRM = await fixture('recon-cart-phase85-step2.html');
const DROP = await fixture('recon-drop-landing.html');
const DROP_CONFIRM = await fixture('recon-drop-paso2-confirmacion.html');

// What the recorded cart holds: six classes, two of them practices.
const REVIEWED = [
  { classNbr: '3656', name: 'FIS-139', label: 'FIS FIS139-101 (3656)' },
  { classNbr: '5227', name: 'ICC-321', label: 'ICC ICC321-101 (5227)' },
  { classNbr: '5228', name: 'ICC-321', label: 'ICC ICC321-171 (5228)' },
  { classNbr: '5234', name: 'ICC-451', label: 'ICC ICC451-101 (5234)' },
  { classNbr: '5235', name: 'ICC-451', label: 'ICC ICC451-171 (5235)' },
  { classNbr: '5236', name: 'ICC-471', label: 'ICC ICC471-101 (5236)' },
];

const answerPage = (rows) =>
  `<title>3. View results</title><body>${rows
    .map(
      ([label, message], i) =>
        `<div id="win0divR_CLASS_NAME$${i}"><span id="R_CLASS_NAME$${i}">${label}</span></div>` +
        `<div id="win0divDERIVED_REGFRM1_SS_MESSAGE_LONG$${i}">${message}</div>`
    )
    .join('')}</body>`;

const browser = await chromium.launch(await browserLaunchOptions());
const context = await browser.newContext();

// One page with the portal played by `pages`: `start` answers the address the
// flow opens, `confirm` the next step, `answer` what comes after the click.
async function open({ start, confirm, answer }) {
  const seen = { finals: 0, order: [] };
  const bridge = `<script>document.addEventListener('click', (event) => {
    const value = event.target?.value;
    if (value === 'Proceed to Step 2 of 3' || value === 'Drop Selected Classes') { event.preventDefault(); event.stopImmediatePropagation(); location.href = 'https://portal.invalid/confirm'; }
    if (value === 'Finish Enrolling' || value === 'Finish Dropping') { event.preventDefault(); event.stopImmediatePropagation(); location.href = 'https://portal.invalid/final'; }
  }, true)</script>`;
  await context.unrouteAll();
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (route.request().resourceType() !== 'document') return route.abort();
    const html = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: bridge + body });
    if (url === CART_URL || url === DROP_URL) return html(start);
    if (url.endsWith('/confirm')) return html(confirm);
    if (url.endsWith('/final')) {
      seen.finals += 1;
      seen.order.push('click');
      if (answer === null) return route.abort();
      return html(answer);
    }
    return route.abort();
  });
  const page = await context.newPage();
  // Same page, short waits: the recorded portal needs seconds, this one does not.
  const fast = new Proxy(page, {
    get(target, key) {
      if (key === 'waitForTimeout') return () => target.waitForTimeout(60);
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { page: fast, seen, close: () => page.close() };
}

async function enroll({ expected = REVIEWED, termCode = '1930', confirm = CONFIRM, answer = answerPage([]), onSend } = {}) {
  const portal = await open({ start: CART, confirm, answer });
  try {
    const result = await enrollFromCart(portal.page, {
      expected,
      termCode,
      onSend: onSend ?? (() => portal.seen.order.push('recorded')),
    });
    return { result, ...portal.seen };
  } finally {
    await portal.close();
  }
}

const never = ({ result, finals, order }, pattern, why) => {
  assert.equal(finals, 0, `${why}: the final click never happens`);
  assert.deepEqual(order, [], `${why}: nothing is recorded as sent`);
  assert.equal(result.ok, false, why);
  assert.equal(result.sent, false, why);
  assert.match(result.reason, pattern, why);
};

try {
  // ── Enroll: every way the page can differ from the review. ──
  never(await enroll({ expected: REVIEWED.slice(1) }), /sobra FIS FIS139-101 \(3656\)/i, 'a class the review does not have');
  never(
    await enroll({ expected: [...REVIEWED, { classNbr: '9999', name: 'Redes II', label: 'TST TST301-072 (9999)' }] }),
    /falta Redes II, clase 9999/i,
    'a class the page does not have'
  );
  never(
    await enroll({ expected: REVIEWED.map((item) => (item.classNbr === '5236' ? { ...item, classNbr: '5237' } : item)) }),
    /falta ICC-471, clase 5237.*sobra ICC ICC471-101 \(5236\)/i,
    'the same course in another class'
  );
  never(
    await enroll({ expected: REVIEWED.map((item) => (item.classNbr === '5236' ? { ...item, label: 'ICC ICC471-102 (5236)' } : item)) }),
    /cambió ICC-471.*ICC ICC471-102 \(5236\).*ICC ICC471-101 \(5236\)/i,
    'the same class number with another section'
  );
  never(await enroll({ termCode: '1940' }), /ciclo 1930/i, 'another term');
  never(await enroll({ confirm: CONFIRM.replace(/STRM:"\d+"/, '') }), /no dice de qué ciclo/i, 'a page that does not say its term');
  never(await enroll({ expected: [] }), /revisión/i, 'an empty review');
  never(await enroll({ expected: null }), /revisión/i, 'no review');
  never(
    await enroll({ confirm: CONFIRM.replace(/\(5236\)/g, '') }),
    /no pude leer/i,
    'a row whose class number cannot be read'
  );
  never(
    await enroll({ confirm: `${CONFIRM}<div><input type="checkbox" checked> I agree to the terms and conditions</div>` }),
    /no se hizo el clic final/i,
    'terms on the page'
  );
  never(await enroll({ confirm: `${CONFIRM}<p>Pay now to continue</p>` }), /no se hizo el clic final/i, 'a payment on the page');
  {
    // If the attempt cannot be written down first, it does not happen.
    const portal = await open({ start: CART, confirm: CONFIRM, answer: answerPage([]) });
    await assert.rejects(
      enrollFromCart(portal.page, { expected: REVIEWED, termCode: '1930', onSend: () => { throw new Error('disk full'); } }),
      /disk full/
    );
    assert.equal(portal.seen.finals, 0, 'no record, no click');
    await portal.close();
  }

  // ── Enroll: the page is the review, one click, and the answer class by class. ──
  {
    const { result, finals, order } = await enroll({
      answer: answerPage(REVIEWED.map((item) => [item.label, item.classNbr === '5236' ? 'Error: Class 5236 is full.' : 'Success: This class has been added to your schedule.'])),
    });
    assert.equal(finals, 1, 'exactly one click');
    assert.deepEqual(order, ['recorded', 'click'], 'the send is written down before the click');
    assert.equal(result.sent, true);
    assert.equal(result.complete, true);
    assert.deepEqual(
      result.results.map((r) => [r.classNbr, r.outcome, r.full]),
      [['3656', 'in', false], ['5227', 'in', false], ['5228', 'in', false], ['5234', 'in', false], ['5235', 'in', false], ['5236', 'out', true]]
    );
    assert.equal(result.results.at(-1).message, 'Error: Class 5236 is full.', "MiCampus's own words travel");
  }
  {
    // The answer names courses without a class number, and leaves one out.
    const { result } = await enroll({
      answer: answerPage([['FIS 139', 'Success: added.'], ['ICC 321', 'Success: added.'], ['ICC 451', 'Something new here'], ['ICC 471', 'Error: requisites not met.']]),
    });
    assert.deepEqual(result.results.map((r) => r.outcome), ['in', 'in', 'in', 'unknown', 'unknown', 'out']);
    assert.equal(result.complete, false, 'a class without a clear answer leaves the send unknown');
    assert.equal(result.results.at(-1).full, false, 'a refusal is not a full class');
  }
  {
    // The waiting list is not in, and not out either.
    const { result } = await enroll({
      answer: answerPage(
        REVIEWED.map((item) => [
          item.label,
          item.classNbr === '5236'
            ? 'Message: Class 5236 is full. You have been placed on the wait list in position number 3.'
            : item.classNbr === '5234'
              ? 'Success: This class has been added to the wait list.'
              : 'Success: This class has been added to your schedule.',
        ])
      ),
    });
    assert.deepEqual(result.results.map((r) => r.outcome), ['in', 'in', 'in', 'waitlisted', 'in', 'waitlisted']);
    assert.equal(result.results.at(-1).success, false);
    assert.equal(result.complete, true, 'it is a clear answer');
  }
  {
    const { result, finals } = await enroll({ answer: null });
    assert.equal(finals, 1);
    assert.equal(result.sent, true, 'the click went out');
    assert.equal(result.complete, false, 'and nobody answered');
    assert.ok(result.results.every((r) => r.outcome === 'unknown'), 'nothing is assumed');
  }

  {
    // Enrollment day: the page answers at once and draws itself much later.
    const late = `<script>addEventListener('DOMContentLoaded', () => {
      const kept = [...document.body.childNodes]; document.body.replaceChildren();
      setTimeout(() => document.body.append(...kept), 500);
    })</script>`;
    const portal = await open({
      start: late + CART,
      confirm: late + CONFIRM,
      answer: answerPage(REVIEWED.map((item) => [item.label, 'Success: added.'])),
    });
    const result = await enrollFromCart(portal.page, { expected: REVIEWED, termCode: '1930', onSend: () => portal.seen.order.push('recorded') });
    assert.equal(portal.seen.finals, 1, `a slow page is waited for, not taken for an empty cart (${result.reason})`);
    assert.equal(result.complete, true);
    await portal.close();
  }

  // ── Drop. ──
  const LAB = [{ classNbr: '5225', name: 'ICC-233' }, { classNbr: '5226', name: 'ICC-233' }];
  const drop = async ({ expected = LAB, confirm = DROP_CONFIRM, answer = answerPage([]), courseCode = 'ICC-233', term = '1930' } = {}) => {
    const portal = await open({ start: DROP, confirm, answer });
    try {
      const run = dropClass(portal.page, { term, courseCode, classNbr: '5225', expected, onSend: () => portal.seen.order.push('recorded') });
      const result = await run.catch((error) => ({ ok: false, sent: false, reason: error.message }));
      return { result, ...portal.seen };
    } finally {
      await portal.close();
    }
  };
  never(await drop({ expected: LAB.slice(0, 1) }), /sobra ICC ICC233-171 \(5226\)/i, 'the drop would also take a class not reviewed');
  never(await drop({ expected: [...LAB, { classNbr: '7000', name: 'Otra' }] }), /falta Otra, clase 7000/i, 'a reviewed class is not in the drop');
  never(await drop({ courseCode: 'ICC-999' }), /ICC-999/, 'the course is not droppable');
  never(await drop({ term: '1940' }), /1930/, 'another term');
  never(await drop({ confirm: `${DROP_CONFIRM}<p>Acepto los cargos</p>` }), /clic final/i, 'something to accept');
  never(await drop({ expected: null }), /revisión/i, 'a drop without a review');
  {
    const { result, finals, order } = await drop({ answer: answerPage([['ICC 233', 'Success: This class has been removed from your schedule.']]) });
    assert.equal(finals, 1);
    assert.deepEqual(order, ['recorded', 'click']);
    assert.equal(result.outcome, 'in');
    assert.equal(result.ok, true);
  }
  {
    const { result } = await drop({ answer: answerPage([['ICC 233', 'Error: You cannot drop this class.']]) });
    assert.equal(result.ok, false);
    assert.equal(result.outcome, 'out');
    assert.match(result.message, /cannot drop/);
  }
  {
    // One class says yes and the other row is blank: nobody knows about that one.
    const { result } = await drop({ answer: answerPage([['ICC ICC233-101 (5225)', 'Success: removed.'], ['ICC ICC233-171 (5226)', '']]) });
    assert.equal(result.outcome, 'unknown', 'a class without an answer leaves the drop unknown');
    assert.equal(result.ok, false);
    // And a yes for a class nobody reviewed says nothing about these.
    const other = await drop({ answer: answerPage([['ICC ICC471-101 (5236)', 'Success: removed.']]) });
    assert.equal(other.result.outcome, 'unknown');
  }
  {
    // The confirmation page still there, with its legend that says "Dropped", is not an answer.
    const { result } = await drop({ answer: DROP_CONFIRM });
    assert.equal(result.sent, true);
    assert.equal(result.outcome, 'unknown');
    assert.equal(result.ok, false);
  }
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ el clic final solo ocurre si la página lista exactamente lo revisado; lo que no contesta queda sin saber');

// What stands between the student's review and the one click of MiCampus that
// enrolls or drops. PeopleSoft submits everything its confirmation page lists,
// so that page is read and compared with the review, class number by class
// number, right before the click (src/peoplesoft/enroll.js and dropClass.js).
// The answer that comes after is read class by class, and what it does not say
// stays unknown: a send without an answer is never taken for a refusal.

/**
 * Runs in the page (frame.evaluate). The confirmation step and the results step
 * of the enroll and drop wizards share these ids. A row tied to another class (a
 * practice) has no R_CLASS_NAME$N of its own, only the wrapper, so both count.
 */
export function extractWizardRows() {
  const strip = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const byIndex = new Map();
  for (const el of document.querySelectorAll('[id^="win0divR_CLASS_NAME$"], [id^="R_CLASS_NAME$"]')) {
    const match = el.id.match(/^(win0div)?R_CLASS_NAME\$(\d+)$/);
    if (match && (match[1] || !byIndex.has(match[2]))) byIndex.set(match[2], strip(el));
  }
  const message = (index) =>
    strip(document.getElementById(`win0divDERIVED_REGFRM1_SS_MESSAGE_LONG$${index}`)) ||
    strip(document.getElementById(`DERIVED_REGFRM1_SS_MESSAGE_LONG$${index}`));
  return {
    termCode: (document.documentElement.innerHTML.match(/STRM:"(\d+)"/) ?? [])[1] ?? null,
    rows: [...byIndex]
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([index, label]) => ({ index: Number(index), label, message: message(index) })),
  };
}

const SLOW_PAGE_TRIES = 20;

/**
 * True when some frame of the page has `selector`. MiCampus is slowest the day
 * enrollment opens, so after the usual wait it keeps looking up to 20 seconds
 * more: a page still on its way is not an empty cart.
 */
export async function appears(page, selector) {
  for (let tries = 0; ; tries += 1) {
    for (const frame of page.frames()) {
      // A frame that is navigating cannot answer yet.
      if ((await frame.locator(selector).count().catch(() => 0)) > 0) return true;
    }
    if (tries >= SLOW_PAGE_TRIES) return false;
    await page.waitForTimeout(1_000);
  }
}

/** Runs in the cart page: the classes of the schedule in its term, with the name of their status icon. */
export function extractEnrolledRows() {
  const strip = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const iconOf = (el) => {
    const icons = el.closest('tr[id^="trSTDNT_ENRL_SSVW"]')?.querySelectorAll('[id^="win0divDERIVED_REGFRM1_SSR_STATUS_LONG$"] img') ?? [];
    return icons.length === 1 ? (icons[0].getAttribute('src') ?? '').match(/PS_CS_STATUS_([A-Z]+)_ICN/)?.[1] ?? null : null;
  };
  return {
    loaded: Boolean(document.getElementById('DERIVED_REGFRM1_TITLE1')),
    termCode: (document.documentElement.innerHTML.match(/STRM:"(\d+)"/) ?? [])[1] ?? null,
    rows: [...document.querySelectorAll('[id^="win0divE_CLASS_NAME$"]')].map((el) => ({ label: strip(el), icon: iconOf(el) })),
  };
}

// What a send is compared with afterwards: { classes: [{ classNbr, status }],
// unread }. `status` is 'enrolled' or 'waitlisted'. A class whose number or
// status cannot be read goes to `unread` by its label: with something unread,
// "it is not there" is not known.
const ICONS = { SUCCESS: 'enrolled', WAITLIST: 'waitlisted', DROPPED: 'dropped' };

/** The rows of the cart page, or null when it is not a loaded page of that term. */
export function enrolledClasses({ loaded, termCode, rows }, term) {
  if (!loaded || termCode !== term) return null;
  return collect(rows.map((row) => ({ label: row.label, status: ICONS[row.icon] ?? null, numbers: [numberOf(row.label)] })));
}

/** The same from View My Classes: what extractSchedule (mySchedule.js) read, before anything is normalized. */
export function scheduleClasses({ courses, skipped }) {
  const read = collect(
    courses.map((course) => ({
      label: clean(course.label),
      status: statusWord(course.status),
      // A section repeats its number for each of its meetings, or leaves it blank.
      numbers: [...new Set(course.sections.map((section) => clean(section.componentClass)).filter(Boolean))].map((text) => text.match(/(\d+)$/)?.[1] ?? null),
    }))
  );
  const lost = Array.isArray(skipped) ? skipped.map((item) => clean(typeof item === 'string' ? item : item?.label ?? 'una materia')) : [];
  return { ...read, unread: [...read.unread, ...lost] };
}

function statusWord(text) {
  const word = clean(text);
  if (/^(enrolled|inscrit[ao])$/i.test(word)) return 'enrolled';
  if (/^(waiting|wait ?-?list(ed)?|en (lista de )?espera)$/i.test(word)) return 'waitlisted';
  if (/^(dropped|dad[ao] de baja|baja)$/i.test(word)) return 'dropped';
  return null;
}

function collect(rows) {
  const classes = [];
  const unread = [];
  for (const { label, status, numbers } of rows) {
    if (status === 'dropped') continue;
    if (!status || !numbers.length || !numbers.every(Boolean)) unread.push(label || 'una clase sin nombre');
    else for (const classNbr of numbers) classes.push({ classNbr, status });
  }
  return { classes, unread };
}

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const numberOf = (label) => clean(label).match(/\((\d+)\)$/)?.[1] ?? null;

/**
 * null when the page lists exactly the reviewed classes; otherwise the
 * difference in words. `expected` is [{ classNbr, name, label? }]; with a label,
 * the course and section MiCampus prints have to be the same too.
 */
export function differenceFromReview(expected, page, { termCode = null } = {}) {
  if (!Array.isArray(expected) || expected.length === 0) {
    return 'No hay una revisión tuya con materias para comparar. No se envió nada.';
  }
  if (!page.termCode) return 'La confirmación de MiCampus no dice de qué ciclo es. No se envió nada.';
  if (termCode && page.termCode !== termCode) {
    return `MiCampus mostró el ciclo ${page.termCode}, no el ${termCode} que revisaste. No se envió nada.`;
  }
  const byNumber = new Map();
  const extra = [];
  for (const row of page.rows) {
    const number = numberOf(row.label);
    if (!number) return `En la confirmación de MiCampus hay una clase que no pude leer ("${clean(row.label)}"). No se envió nada.`;
    if (byNumber.has(number)) extra.push(`sobra ${clean(row.label)}`);
    byNumber.set(number, clean(row.label));
  }
  const wanted = new Map(expected.map((item) => [String(item.classNbr), item]));
  const missing = [];
  const changed = [];
  for (const [number, item] of wanted) {
    const label = byNumber.get(number);
    if (label === undefined) missing.push(`falta ${item.name ?? 'una materia'}, clase ${number}`);
    else if (item.label && clean(item.label) !== label) changed.push(`cambió ${item.name}: revisaste ${clean(item.label)} y ahora dice ${label}`);
  }
  for (const [number, label] of byNumber) if (!wanted.has(number)) extra.push(`sobra ${label}`);
  const parts = [...missing, ...extra, ...changed];
  return parts.length ? `MiCampus ya no tiene lo que revisaste: ${parts.join('; ')}. No se envió nada.` : null;
}

// "ICC ICC321-101 (5227)" also answers as "ICC321-101" or "ICC 321".
const squash = (text) => clean(text).toUpperCase().replace(/\s+/g, '');
function namesOf(item) {
  const match = clean(item.label).match(/^(\S+)\s+(\S+)-(\S+?)\s*\(\d+\)$/);
  const course = match ? squash(match[2]) : squash(item.name).replace(/-/g, '');
  return { course, section: match ? `${course}-${squash(match[3])}` : null };
}

const FULL = /\bfull\b|\bclosed\b|no (available|open) seats|\bllen[ao]s?\b|sin cupos?/i;

const WAIT_LIST = /wait ?-?list|lista de espera/i;
const ON_WAIT_LIST = /(been|was) (placed|added|put) (on|to|in) (the |a )?wait ?-?list|(agregad|añadid|colocad|puest)[oa]s? .*lista de espera/i;

function outcomeOf(message) {
  if (/^error/i.test(message)) return 'out';
  if (!/^(success|message)/i.test(message)) return 'unknown';
  if (ON_WAIT_LIST.test(message)) return 'waitlisted';
  return /^success/i.test(message) && !WAIT_LIST.test(message) ? 'in' : 'unknown';
}

/**
 * What MiCampus answered for each reviewed class: 'in' only with its "Success",
 * 'out' only with its "Error", 'waitlisted' when it says it is on the waiting
 * list, 'unknown' for everything else, silence included. `complete` says every
 * class has a clear answer.
 */
export function readAnswers(expected, rows) {
  const answered = rows.filter((row) => row.message);
  const answerFor = (item) => {
    // Its own row counts even when it is blank: that is a class without an answer.
    const exact = rows.filter((row) => numberOf(row.label) === String(item.classNbr));
    if (exact.length) return exact;
    const names = namesOf(item);
    const unnumbered = answered.filter((row) => !numberOf(row.label));
    const label = (row) => squash(row.label);
    const bySection = names.section ? unnumbered.filter((row) => label(row).endsWith(names.section)) : [];
    if (bySection.length) return bySection;
    return names.course ? unnumbered.filter((row) => label(row).endsWith(names.course)) : [];
  };
  const results = expected.map((item) => {
    const found = answerFor(item);
    const message = found.length === 1 ? clean(found[0].message) : '';
    const outcome = outcomeOf(message);
    return {
      classNbr: String(item.classNbr),
      classLabel: item.label ?? item.name ?? String(item.classNbr),
      outcome,
      success: outcome === 'in',
      full: outcome === 'out' && FULL.test(message),
      message,
    };
  });
  return { results, complete: results.every((result) => result.outcome !== 'unknown') };
}

const ANSWER_TRIES = 45;

/**
 * Waits for the results step after the click. It only reads: the click is never
 * repeated. Gives back whatever rows there are when the time is over.
 */
export async function waitForAnswers(page, frameOf) {
  let rows = [];
  for (let i = 0; i < ANSWER_TRIES; i += 1) {
    await page.waitForTimeout(1_000);
    // Between two pages there is nothing to read yet; the next turn reads again.
    const read = await frameOf(page).evaluate(extractWizardRows).catch(() => null);
    if (!read) continue;
    const settled = read.rows.length > 0 && read.rows.every((row) => row.message);
    rows = read.rows;
    if (settled) break;
  }
  return rows;
}

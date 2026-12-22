import { assertNoConsentGate } from './consentGate.js';
import { DROP_URL } from './constants.js';
import { splitCourseCode, courseCodeToString } from '../shared/courseCode.ts';
import { knownSubjects } from './browseCatalog.js';
import { dropResultSchema } from '../shared/schemas.ts';
import { appears, differenceFromReview, extractWizardRows, readAnswers, waitForAnswers } from './finalStep.js';

const NO_REVIEW =
  'Dar de baja solo lo confirmas tú, con una revisión tuya: te la dejé preparada en mikampus, en Inscripción. No se dio de baja nada.';

function contentFrame(page) {
  return page.frame({ name: 'TargetContent' }) || page.mainFrame();
}

export function extractDropOptions() {
  const strip = (el) => (el ? el.textContent.replace(/\s+/g, ' ').replace(/ /g, ' ').trim() : '');
  const termCode = (document.documentElement.innerHTML.match(/STRM:"(\d+)"/) ?? [])[1] ?? null;
  const termLabel = (strip(document.querySelector('[id^="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$"]')).split('|')[0] || '').trim();
  const options = [];
  for (const checkbox of document.querySelectorAll('input[id^="DERIVED_REGFRM1_SSR_SELECT$"][type="checkbox"]')) {
    const i = checkbox.id.split('$').at(-1);
    options.push({
      index: Number(i),
      checkboxId: checkbox.id,
      classLabel: strip(document.getElementById(`R_CLASS_NAME$${i}`)) || strip(checkbox.closest('tr')),
      description: strip(document.getElementById(`P_CLASS_DESCR$${i}`)),
    });
  }
  return { termCode, termLabel: termLabel || null, options };
}

export function parseDropOptions(raw, { subjects = [] } = {}) {
  return raw.options.map((option) => {
    // "ICC ICC233-101 (5225)"
    const match = option.classLabel.match(/^([A-Z0-9-]{1,6})\s+(\S+?)-(\S+?)\s*\((\d+)\)$/);
    const split = match
      ? splitCourseCode(match[2], { subjectHint: match[1], knownSubjects: subjects })
      : null;
    return {
      ...option,
      courseCode: split ? courseCodeToString(split) : null,
      section: match?.[3] ?? null,
      classNbr: match?.[4] ?? null,
    };
  });
}

async function chooseTermIfNeeded(page, targetTerm) {
  for (const frame of page.frames()) {
    const radios = frame.locator('input[name^="SSR_DUMMY_RECV1$sels$"]');
    if ((await radios.count().catch(() => 0)) === 0) continue;
    const choices = await frame.evaluate(() =>
      [...document.querySelectorAll('input[name^="SSR_DUMMY_RECV1$sels$"]')].map((radio) => ({
        id: radio.id,
        value: radio.value,
        label: radio.closest('tr')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      }))
    );
    const choice = choices.find((item) => item.value === targetTerm || item.label.includes(targetTerm));
    if (!choice) throw new Error(`El ciclo ${targetTerm} no está disponible para dar de baja`);
    await frame.locator(`[id="${choice.id}"]`).check();
    const button = frame.locator('input[value="Continue"], input[value="Continuar"]');
    if ((await button.count()) > 0) await button.first().click();
    await page.waitForTimeout(6_000);
    return;
  }
}

let unreviewedHandler = () => {};

/**
 * A drop asked without a review (the write lane of an agent) touches nothing:
 * this hands what was asked to the reviews, so the student finds it in
 * Inscripción. src/enrollmentReview.js sets it.
 */
export function setUnreviewedDropHandler(handler) {
  const previous = unreviewedHandler;
  unreviewedHandler = handler;
  return () => {
    unreviewedHandler = previous;
  };
}

/**
 * Drops one course, only with the student's review (`expected`, every class
 * number the drop takes) and only if MiCampus's confirmation lists exactly
 * that. `onSend` records the send right before the click. Before the click it
 * throws; after it, silence comes back as outcome 'unknown', never as a no.
 */
export async function dropClass(page, { term, courseCode, classNbr, expected = null, onSend = null, onStep = () => {} }) {
  if (!Array.isArray(expected) || expected.length === 0 || typeof onSend !== 'function') {
    unreviewedHandler({ term, courseCode, classNbr });
    return {
      ok: false,
      sent: false,
      outcome: 'out',
      courseCode,
      classLabel: courseCode,
      reason: NO_REVIEW,
      message: NO_REVIEW,
    };
  }
  onStep(`abriendo la baja de ${courseCode}…`);
  await page.goto(DROP_URL, { waitUntil: 'commit' });
  await page.waitForTimeout(6_000);
  const classes = 'input[id^="DERIVED_REGFRM1_SSR_SELECT$"]';
  await appears(page, `${classes}, input[name^="SSR_DUMMY_RECV1$sels$"]`);
  await chooseTermIfNeeded(page, term);
  await appears(page, classes);

  let frame = contentFrame(page);
  const raw = await frame.evaluate(extractDropOptions);
  if (term && raw.termCode && raw.termCode !== term) {
    throw new Error(`MiCampus mostró el ciclo ${raw.termCode}, no el ${term}. No se dio de baja nada.`);
  }
  // Only the main class of a course has a checkbox: its practices go with it.
  const reviewed = new Set(expected.map((item) => String(item.classNbr)));
  const option = parseDropOptions(raw, { subjects: knownSubjects() }).find(
    (item) => item.courseCode === courseCode && reviewed.has(item.classNbr)
  );
  if (!option) throw new Error(`${courseCode} no aparece entre las materias que MiCampus permite dar de baja. No se dio de baja nada.`);

  onStep('preparando la confirmación…');
  await frame.locator(`[id="${option.checkboxId}"]`).check();
  await frame.locator('input[value="Drop Selected Classes"]').click();
  await page.waitForTimeout(6_000);
  const confirms = 'input[value="Finish Dropping"]';
  const arrived = await appears(page, confirms);
  frame = contentFrame(page);
  const button = frame.locator(confirms);
  if (!arrived) throw new Error('MiCampus no llegó a la confirmación de la baja. No se dio de baja nada.');
  // Terms or a declaration: the drop does not happen (consentGate.js).
  await assertNoConsentGate(frame);
  const difference = differenceFromReview(expected, await frame.evaluate(extractWizardRows), { termCode: term });
  if (difference) throw new Error(difference);

  onStep(`confirmando la baja de ${courseCode}…`);
  onSend();
  let answer = { outcome: 'unknown', message: '' };
  try {
    await button.click({ noWaitAfter: true });
    answer = dropAnswer(expected.map((item) => ({ classNbr: item.classNbr, name: courseCode })), await waitForAnswers(page, contentFrame));
  } catch (error) {
    answer = { outcome: 'unknown', message: error.message };
  }
  const ok = answer.outcome === 'in';
  return {
    ...dropResultSchema.parse({
      ok,
      courseCode,
      classLabel: option.classLabel,
      message: answer.message || 'MiCampus no contestó si la baja se hizo.',
    }),
    sent: true,
    outcome: answer.outcome,
  };
}

// The page of one course: every reviewed class needs its answer and all have to
// agree. A blank row, or a yes for another class, leaves the drop unknown. The
// page also carries a legend with the word "Dropped" when nothing was dropped,
// so only the messages of the rows count.
function dropAnswer(expected, rows) {
  const message = [...new Set(rows.map((row) => row.message).filter(Boolean))].join(' ');
  const outcomes = new Set(readAnswers(expected, rows).results.map((result) => result.outcome));
  const [outcome] = outcomes;
  const clear = outcomes.size === 1 && (outcome === 'in' || outcome === 'out') && rows.every((row) => row.message);
  return { outcome: clear ? outcome : 'unknown', message };
}

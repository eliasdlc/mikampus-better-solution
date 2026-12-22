import { CART_URL, CONTENT_FRAME_NAME } from './constants.js';
import { consentGateIn } from './consentGate.js';
import { differenceFromReview, extractWizardRows, readAnswers, waitForAnswers } from './finalStep.js';

function contentFrame(page) {
  return page.frame({ name: CONTENT_FRAME_NAME }) || page.mainFrame();
}

const stopped = (reason) => ({ ok: false, sent: false, complete: false, reason, results: [] });

// The wizard (Step 1 -> 2 -> 3) runs over the WHOLE cart: PeopleSoft offers no
// way to pick classes. It judges each one on its own: the ones with seats enter
// and the full ones answer "Error: Class X is full" with no other effect. That
// is why the page is compared with the review before the only click that sends.
//
// This half reaches the confirmation step and submits nothing.
export async function prepareEnrollment(page) {
  await page.goto(CART_URL, { waitUntil: 'commit' });
  await page.waitForTimeout(5000);

  const step1Button = contentFrame(page).locator('input[value="Proceed to Step 2 of 3"]');
  if ((await step1Button.count()) === 0) {
    return stopped('MiCampus no ofrece continuar con el carrito: puede estar vacío o tu cita no ha abierto. No se envió nada.');
  }
  await step1Button.click();
  await page.waitForTimeout(5000);

  const step2Button = contentFrame(page).locator('input[value="Finish Enrolling"]');
  if ((await step2Button.count()) === 0) {
    return stopped('MiCampus no llegó a la confirmación del carrito. No se envió nada.');
  }
  return { ok: true };
}

/**
 * Submits a wizard that prepareEnrollment left on the confirmation step, only if
 * that page lists exactly `expected` (the student's review). `onSend` runs right
 * before the click and records it: if it throws there is no click. It never
 * navigates and never retries. After the click it does not throw either:
 * silence comes back as `complete: false`.
 */
export async function finishPreparedEnrollment(page, { expected = null, termCode = null, onSend } = {}) {
  const frame = contentFrame(page);
  const button = frame.locator('input[value="Finish Enrolling"]');
  if ((await button.count()) === 0) return stopped('MiCampus no está en la confirmación del carrito. No se envió nada.');

  // Terms, a declaration or a payment: no final click (consentGate.js).
  const gate = await consentGateIn(frame);
  if (gate) return stopped(gate);
  const difference = differenceFromReview(expected, await frame.evaluate(extractWizardRows), { termCode });
  if (difference) return stopped(difference);
  if (typeof onSend !== 'function') return stopped('El envío no quedó anotado. No se envió nada.');

  onSend();
  try {
    await button.click({ noWaitAfter: true });
    return { ok: true, sent: true, ...readAnswers(expected, await waitForAnswers(page, contentFrame)) };
  } catch (error) {
    // The click may have gone out: nobody knows, and that is what it says.
    return { ok: true, sent: true, ...readAnswers(expected, []), note: error.message };
  }
}

export async function enrollFromCart(page, options) {
  const prepared = await prepareEnrollment(page);
  if (!prepared.ok) return prepared;
  return finishPreparedEnrollment(page, options);
}

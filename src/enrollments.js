import { enrollFromCart } from './peoplesoft/enroll.js';
import { withPage } from './session.js';
import { logAction } from './db.js';
// A cycle on purpose: scheduler.js owns the event feed and re-exports
// runEnrollNow for its callers. Both sides only use the other at call time.
import { emitEvent } from './scheduler.js';

// The student's manual enrollment over the whole cart, and nothing else. It
// runs only when a route the student confirms calls it (POST /api/enroll) or
// the write lane does; scripts/test-enroll-guard.mjs fails if any other module
// reaches it or the MiCampus enroll flow. Nothing enrolls by itself
// (DESIGN.md, Inscripción ronda 4).

// `withPage` is a FIFO line: queueing a cart refresh ahead of a submit really
// delays it, and that delay costs seats. The sync orchestrator asks
// enrollmentInFlight() through portalPriorityHold before queueing anything.
let criticalOps = 0;

export function enrollmentInFlight() {
  return criticalOps > 0;
}

async function withEnrollmentPriority(fn) {
  criticalOps += 1;
  try {
    return await fn();
  } finally {
    criticalOps -= 1;
  }
}

// A transport seam, not a product alternative: lets a test prove that nothing
// calls the portal without opening Chromium.
let submitCart = (userId) => withPage(userId, (page) => enrollFromCart(page), { retry: false });

export function setEnrollmentSubmitter(submitter) {
  const previous = submitCart;
  submitCart = submitter;
  return () => {
    submitCart = previous;
  };
}

export async function runEnrollNow(userId, reason) {
  emitEvent({ type: 'log', userId, message: `Ejecutando inscripción (${reason})...` });
  let result;
  try {
    result = await withEnrollmentPriority(() => submitCart(userId));
  } catch (err) {
    // Whether the submit arrived is unknown: the audit log says so (ok NULL).
    logAction({ userId, action: 'enroll', detail: reason, response: err.message, ok: null });
    emitEvent({
      type: 'notice',
      userId,
      level: 'error',
      title: 'La inscripción falló',
      body: err.message,
      key: 'enroll-error',
    });
    throw err;
  }

  return recordEnrollResult(userId, result, reason);
}

function recordEnrollResult(userId, result, reason) {
  if (!result.ok) {
    logAction({ userId, action: 'enroll', detail: reason, response: result.reason, ok: false });
    emitEvent({
      type: 'notice',
      userId,
      level: 'error',
      title: 'No se pudo procesar el carrito',
      body: result.reason,
      key: `enroll-not-ok:${result.reason}`,
    });
    return result;
  }

  // One audit row per class, with the portal's literal answer ("Success: ..."
  // / "Error: Class 4521 is full"), written at the moment it happens.
  for (const r of result.results) {
    logAction({ userId, action: 'enroll', detail: r.classLabel, response: r.message, ok: r.success });
  }

  const failures = result.results.filter((r) => !r.success);
  emitEvent({ type: 'enroll-result', userId, results: result.results, reason });

  if (failures.length > 0) {
    emitEvent({
      type: 'log',
      userId,
      message: `Sin cupo todavía: ${failures.map((f) => f.classLabel).join(', ')}`,
    });
  }
  return result;
}

// La parada ante términos, declaraciones y pagos.
//
// Una herramienta de mikampus no acepta términos, no firma, no certifica y no
// paga en nombre de nadie. Si la pantalla de confirmación de PeopleSoft trae
// algo de eso, el clic final no ocurre: la herramienta se detiene y dice qué
// vio. La regla nace del carril de escritura del MCP, que es el que actúa
// sin que la persona esté mirando la pantalla, y para todo lo desatendido.
//
// Se mira SOLO la pantalla de confirmación (el paso 2 de inscribir y de dar de
// baja), no el paso 1: el paso 1 de la baja usa casillas para elegir la materia
// y eso no es una declaración. Corre siempre, también en la inscripción
// programada y en la del vigía: una inscripción desatendida que acepta
// términos es justo lo que esta regla prohíbe. Las dos pantallas de
// confirmación grabadas en fixtures/ no traen ninguna casilla ni ninguna de
// estas palabras, y scripts/test-mcp-write.mjs lo verifica contra ellas para
// que la parada no frene una inscripción legítima.

export const CONSENT_PATTERNS = [
  /t[ée]rminos\s+y\s+condiciones/i,
  /terms\s+(and|&)\s+conditions/i,
  /\bacepto\b/i,
  /\bi\s+agree\b/i,
  /\bdeclaro\b/i,
  /\bcertifico\b/i,
  /\bi\s+certify\b/i,
  /\bfirma(r)?\b/i,
  /\bsignature\b/i,
  /\bpago\b/i,
  /\bpayment\b/i,
  /\bpay\s+now\b/i,
];

/**
 * Corre dentro del frame de PeopleSoft (frame.evaluate). Devuelve el texto
 * visible y cuántas casillas hay, sin decidir nada: la decisión es de
 * `consentReason`, que se puede probar sin navegador.
 */
export function extractConsentSignals() {
  const body = document.body?.innerText ?? '';
  const boxes = Array.from(document.querySelectorAll('input[type="checkbox"]')).filter(
    (box) => box.offsetParent !== null
  ).length;
  return { text: body.replace(/\s+/g, ' ').slice(0, 20_000), checkboxes: boxes };
}

/** null si no hay nada que aceptar; si no, el motivo legible de la parada. */
export function consentReason({ text = '', checkboxes = 0 } = {}) {
  const hit = CONSENT_PATTERNS.map((pattern) => String(text).match(pattern)).find(Boolean);
  if (hit) {
    const at = Math.max(0, hit.index - 60);
    const context = String(text).slice(at, hit.index + hit[0].length + 60).trim();
    return `La pantalla de confirmación de PeopleSoft pide algo que mikampus no acepta por nadie ("${context}"). No se hizo el clic final.`;
  }
  if (checkboxes > 0) {
    return `La pantalla de confirmación de PeopleSoft trae ${checkboxes} casilla(s) que no estaban en el flujo conocido. Puede ser una declaración: no se hizo el clic final.`;
  }
  return null;
}

/** El motivo de la parada para la pantalla actual del frame, o null. */
export async function consentGateIn(frame) {
  return consentReason(await frame.evaluate(extractConsentSignals));
}

/** Lanza si la pantalla actual del frame pide aceptar, firmar o pagar algo. */
export async function assertNoConsentGate(frame) {
  const reason = await consentGateIn(frame);
  if (reason) {
    const error = new Error(reason);
    error.code = 'MIKAMPUS_CONSENT_GATE';
    throw error;
  }
}

// A source the student turned off (web/src/panel/ui/paused.ts): the words and
// which of a page's sources says them. Pure; every row is invented.
import assert from 'node:assert/strict';
import { pausedSource, pausedWords } from '../web/src/panel/ui/paused.ts';

assert.equal(
  pausedWords('hoy, 1:48 p. m.'),
  'Apagaste esta lectura; lo que ves es de hoy, 1:48 p. m. Se enciende en Ajustes, Conexiones.',
  'con lectura guardada dice de cuándo es, sin doble punto'
);
assert.equal(pausedWords(), 'Apagaste esta lectura y no hay nada guardado. Se enciende en Ajustes, Conexiones.');

const on = { key: 'holds', lastSuccessAt: '2027-01-19T17:48:00.000Z' };
const off = { key: 'evaluations', lastSuccessAt: null, paused: { group: 'payments', label: 'Pagos y trámites' } };
assert.equal(pausedSource(on, off), off, 'una sola fuente apagada de la página basta');
assert.equal(pausedSource(on, null), null, 'una fuente encendida o ausente no está en pausa');

console.log('✓ panel: una fuente apagada lo dice con las mismas palabras');

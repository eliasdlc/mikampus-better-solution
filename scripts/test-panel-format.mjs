// One formatter per type for the Panel (DESIGN.md, "Un formateador por tipo").
// The same value must read the same on every screen, so each type is written
// once, in web/src/panel/format.ts, and tested here. All the functions are pure:
// the clock is always an argument.
import assert from 'node:assert/strict';

const f = await import('../web/src/panel/format.ts');

// ── Money: `RD$ 18,450`, also in the big figure ────────────────────────────
assert.equal(f.money(18450), 'RD$ 18,450');
assert.equal(f.money(0), 'RD$ 0');
assert.equal(f.money(950), 'RD$ 950');
assert.equal(f.money(1234567), 'RD$ 1,234,567');
assert.equal(f.money(18450.5), 'RD$ 18,450.50', 'cents appear only when the amount has them');
assert.equal(f.money(-1200), '-RD$ 1,200', 'the sign goes before the currency');
// A missing amount is never a zero (never invent a number).
assert.equal(f.money(null), 'sin dato');
assert.equal(f.money(undefined), 'sin dato');
assert.equal(f.money(Number.NaN), 'sin dato');
// The API sends integer cents: read as pesos, a payment looks 100 times bigger.
assert.equal(f.moneyFromCents(1845000, 'DOP'), 'RD$ 18,450');
assert.equal(f.moneyFromCents(1845050, 'DOP'), 'RD$ 18,450.50');
assert.equal(f.moneyFromCents(-120000, 'DOP'), '-RD$ 1,200');
assert.equal(f.moneyFromCents(5000, 'USD'), 'USD 50', 'another currency is never shown as pesos');
assert.equal(f.moneyFromCents(5000, null), 'sin dato', 'an amount without its currency is not guessed');
assert.equal(f.moneyFromCents(null, 'DOP'), 'sin dato');

// ── Dates: short `vie 22 ene`, long `viernes 22 de enero` ──────────────────
assert.equal(f.shortDate('2027-01-22'), 'vie 22 ene');
assert.equal(f.longDate('2027-01-22'), 'viernes 22 de enero');
assert.equal(f.shortDate('2026-12-21'), 'lun 21 dic');
assert.equal(f.longDate('2026-09-01'), 'martes 1 de septiembre');
// A date-only string is a calendar day: no timezone may move it.
assert.equal(f.shortDate('2027-03-01'), 'lun 1 mar');
assert.equal(f.shortDate(new Date(2027, 0, 22, 23, 59)), 'vie 22 ene', 'a Date reads in local time');
assert.equal(f.shortDate('2027-01-22T08:00:00'), 'vie 22 ene');
assert.equal(f.shortDate(null), 'sin fecha');
assert.equal(f.longDate('no es una fecha'), 'sin fecha');

// ── Relative first, exact after: `en 3 días, vie 22 ene` ───────────────────
const now = new Date(2027, 0, 19, 15, 30); // martes 19 ene 2027, 3:30 p. m.
assert.equal(f.relativeThenExact('2027-01-22', now), 'en 3 días, vie 22 ene');
assert.equal(f.relativeThenExact('2027-01-19', now), 'hoy, mar 19 ene');
assert.equal(f.relativeThenExact('2027-01-20', now), 'mañana, mié 20 ene');
assert.equal(f.relativeThenExact('2027-01-18', now), 'ayer, lun 18 ene');
assert.equal(f.relativeThenExact('2027-01-14', now), 'hace 5 días, jue 14 ene');
assert.equal(f.relativeThenExact('2027-02-19', now), 'en 31 días, vie 19 feb');
assert.equal(f.relativeThenExact(new Date(2027, 0, 19, 23, 59), now), 'hoy, mar 19 ene', 'the hour does not change the day');
assert.equal(f.relativeThenExact(null, now), 'sin fecha');

// ── Time: `1:48 p. m.` ─────────────────────────────────────────────────────
assert.equal(f.time(new Date(2027, 0, 19, 13, 48)), '1:48 p. m.');
assert.equal(f.time(new Date(2027, 0, 19, 9, 5)), '9:05 a. m.');
assert.equal(f.time(new Date(2027, 0, 19, 0, 0)), '12:00 a. m.', 'midnight is 12 a. m.');
assert.equal(f.time(new Date(2027, 0, 19, 12, 0)), '12:00 p. m.', 'noon is 12 p. m.');
assert.equal(f.time('14:30'), '2:30 p. m.', 'a bare HH:MM reads as a wall-clock time');
assert.equal(f.time('2027-01-19T08:15:00'), '8:15 a. m.');
assert.equal(f.time(null), 'sin hora');
assert.equal(f.time('25:99'), 'sin hora');

// A sentence that ends in a time never carries two periods ("p. m..").
assert.equal(f.sentence(`Lo que ves es de ${f.time('13:48')}`), 'Lo que ves es de 1:48 p. m.');
assert.equal(f.sentence('Lo que ves es de antes'), 'Lo que ves es de antes.');

// ── Academic cycle: always `2027-1`, never a bare year or a month ──────────
assert.equal(f.cycle(2027, 1), '2027-1');
assert.equal(f.cycle(2026, 3), '2026-3');
assert.equal(f.cycleFromStart('2027-01-11'), '2027-1', 'a January start is cycle 1');
assert.equal(f.cycleFromStart('2027-04-26'), '2027-2', 'the late April start is cycle 2');
assert.equal(f.cycleFromStart('2026-09-01'), '2026-3', 'September is cycle 3');
assert.equal(f.cycleFromStart(null), 'sin ciclo');
assert.equal(f.cycle(2027, 4), 'sin ciclo', 'a fourth cycle does not exist');

// ── Career percent: shown only when the data exists ────────────────────────
assert.equal(f.careerPercent({ taken: 120, required: 193 }), 62, 'taken over required, rounded');
assert.equal(f.careerPercent({ taken: 0, required: 193 }), 0, 'zero taken is a real zero');
assert.equal(f.careerPercent({ taken: 193, required: 193 }), 100);
assert.equal(f.careerPercent({ taken: 250, required: 193 }), 100, 'never above 100');
assert.equal(f.careerPercent({ taken: null, required: 193 }), null, 'unknown taken is not zero');
assert.equal(f.careerPercent({ taken: 120, required: null }), null);
assert.equal(f.careerPercent({ taken: 120, required: 0 }), null, 'no divide by zero');
assert.equal(f.careerPercent(null), null);

// ── Panel rules (web/src/panel/rules.ts): navigation, keys, typed word ─────
const r = await import('../web/src/panel/rules.ts');

// The four destinations, in order, with the keys 1 to 4.
assert.deepEqual(
  r.DESTINATIONS.map((d) => [d.id, d.to, d.key]),
  [
    ['ahora', '/', '1'],
    ['hoy', '/hoy', '2'],
    ['notas', '/notas', '3'],
    ['carrera', '/carrera', '4'],
  ]
);
assert.equal(r.destinationForKey('1')?.id, 'ahora');
assert.equal(r.destinationForKey('4')?.id, 'carrera');
assert.equal(r.destinationForKey('5'), null, 'there is no fifth destination');
assert.equal(r.destinationForKey('a'), null);

// A pushed page keeps its parent active (DESIGN.md, Estructura).
assert.equal(r.activeDestination('/'), 'ahora');
assert.equal(r.activeDestination('/hoy'), 'hoy');
assert.equal(r.activeDestination('/hoy/aula'), 'hoy');
assert.equal(r.activeDestination('/dinero'), 'hoy', 'Dinero is a card of Hoy');
assert.equal(r.activeDestination('/inscripcion'), 'hoy');
assert.equal(r.activeDestination('/inscripcion/ciclo'), 'hoy');
assert.equal(r.activeDestination('/tramites'), 'hoy');
assert.equal(r.activeDestination('/cambios'), 'ahora', 'the history opens from "Desde ayer" in Ahora');
assert.equal(r.activeDestination('/notas/42'), 'notas');
assert.equal(r.activeDestination('/carrera'), 'carrera');
assert.equal(r.activeDestination('/ajustes'), null, 'Ajustes is not one of the four');
assert.equal(r.activeDestination('/ajustes/agentes'), null);
assert.equal(r.activeDestination('/notasfalsas'), null, 'a prefix is not a parent unless it ends at a slash');

// Only pushed pages carry "Atrás"; the four destinations do not.
assert.equal(r.isPushedPage('/'), false);
assert.equal(r.isPushedPage('/hoy'), false);
assert.equal(r.isPushedPage('/notas'), false);
assert.equal(r.isPushedPage('/notas/42'), true);
assert.equal(r.isPushedPage('/dinero'), true);
assert.equal(r.isPushedPage('/ajustes/agentes'), true);
assert.equal(r.isPushedPage('/hoy/aula'), true);

// Number keys must not steal typing or a browser shortcut.
const typing = { target: { tagName: 'INPUT', isContentEditable: false }, key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
assert.equal(r.shouldHandleDestinationKey(typing), false, 'typing in a field is not navigation');
assert.equal(r.shouldHandleDestinationKey({ ...typing, target: { tagName: 'DIV', isContentEditable: true } }), false);
assert.equal(r.shouldHandleDestinationKey({ ...typing, target: { tagName: 'TEXTAREA' } }), false);
assert.equal(r.shouldHandleDestinationKey({ ...typing, target: { tagName: 'BODY' }, ctrlKey: true }), false, 'Ctrl+1 is the browser tab');
assert.equal(r.shouldHandleDestinationKey({ ...typing, target: { tagName: 'BODY' }, metaKey: true }), false);
assert.equal(r.shouldHandleDestinationKey({ ...typing, target: { tagName: 'BODY' } }), true);
assert.equal(r.shouldHandleDestinationKey({ ...typing, target: { tagName: 'BODY' }, key: '7' }), false);

// The red key stays disabled until the exact word is typed.
assert.equal(r.matchesWord('BORRAR', 'BORRAR'), true);
assert.equal(r.matchesWord(' BORRAR ', 'BORRAR'), true, 'surrounding spaces are not the student\'s fault');
assert.equal(r.matchesWord('borrar', 'BORRAR'), false, 'case matters: the word is a deliberate act');
assert.equal(r.matchesWord('BORRA', 'BORRAR'), false);
assert.equal(r.matchesWord('', ''), false, 'an empty word never unlocks anything');

// The skeleton never flashes: it waits 300 ms before it shows.
assert.equal(r.SKELETON_DELAY_MS, 300);

console.log('✓ panel: formats, destinations, keys 1 to 4, pushed pages and the typed word');

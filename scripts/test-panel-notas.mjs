// The words and dates of Notas. The server sends the time of the last read as
// SQLite does ("2027-01-19 17:48:00", UTC with no Z): reading it as local time
// showed "5:48 p. m." at 1:50 p. m. in Santo Domingo. Every date is invented.
process.env.TZ = 'America/Santo_Domingo';
import assert from 'node:assert/strict';
const { readWhen, readLabel, dueLabel, percent } = await import('../web/src/panel/notas/copy.ts');

const now = new Date('2027-01-19T13:50:00-04:00');
const source = (lastSuccessAt) => ({ key: 'pvaGrades', platform: 'pva', status: 'ok', lastSuccessAt });

assert.equal(readWhen(source('2027-01-19 17:48:00'), now), 'hoy, 1:48 p. m.', 'SQLite UTC without Z');
assert.equal(readWhen(source('2027-01-19T17:48:00.000Z'), now), 'hoy, 1:48 p. m.', 'ISO with Z');
assert.equal(readWhen(source('2027-01-19T13:48:00-04:00'), now), 'hoy, 1:48 p. m.', 'ISO with offset');
assert.equal(readWhen(source('2027-01-18 22:10:00'), now), 'lun 18 ene, 6:10 p. m.', 'another day says the day');
assert.equal(readWhen(source(null), now), null);
assert.equal(readWhen(null, now), null);
assert.equal(readLabel(source('2027-01-19 17:48:00'), now), 'leído hoy, 1:48 p. m., de la PVA');
assert.equal(readLabel(null, now), 'Todavía no se ha leído de la PVA');

assert.equal(dueLabel('2027-01-19T23:59:00-04:00', now), 'hoy');
assert.equal(dueLabel('2027-02-02T23:59:00-04:00', now), 'mar 2 feb');
assert.equal(dueLabel('2027-01-20 03:59:00', now), 'hoy', 'UTC without Z that is still today in Santo Domingo');
assert.equal(dueLabel(null, now), 'sin fecha');

// A figure and its percent sign stay together: a narrow no-break space.
assert.equal(percent(72.4), '72 %');

console.log('✓ panel: las fechas de Notas se leen en la hora del estudiante');

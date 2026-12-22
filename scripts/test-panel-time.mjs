// The panel counts days in Santo Domingo whatever the machine's TZ says.
// Pure: no database, no clock.
import assert from 'node:assert/strict';
import {
  TIME_ZONE,
  atLocalTime,
  dayKeyToMs,
  daysBetween,
  localDayKey,
  localParts,
  startOfLocalDay,
  toLocalIso,
} from '../src/shared/panel/time.ts';

const at = (local) => Date.parse(`${local}:00-04:00`);

// The constant offset matches the zone database for every hour of two years.
const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 3_600_000 * 7) {
  const p = Object.fromEntries(parts.formatToParts(ms).map((part) => [part.type, part.value]));
  const mine = localParts(ms);
  assert.equal(localDayKey(ms), `${p.year}-${p.month}-${p.day}`, `día local de ${new Date(ms).toISOString()}`);
  assert.equal(mine.minutes, Number(p.hour) * 60 + Number(p.minute));
}

// Midnight belongs to the day that starts, 23:59 to the one that ends.
assert.equal(localDayKey(at('2027-01-19T23:59')), '2027-01-19');
assert.equal(localDayKey(at('2027-01-20T00:00')), '2027-01-20');
// 11:59 p. m. in Santo Domingo is already the next day in UTC.
assert.equal(new Date(at('2027-01-19T23:59')).toISOString().slice(0, 10), '2027-01-20');
assert.equal(startOfLocalDay(at('2027-01-19T23:59')), at('2027-01-19T00:00'));
assert.equal(startOfLocalDay(at('2027-01-19T00:00')), at('2027-01-19T00:00'));

assert.equal(localParts(at('2027-01-18T10:00')).weekday, 'Mo', 'la semana empieza el lunes');
assert.equal(localParts(at('2027-01-24T23:00')).weekday, 'Su');

assert.equal(daysBetween(at('2027-01-19T23:59'), at('2027-01-20T00:01')), 1, 'dos minutos después ya es mañana');
assert.equal(daysBetween(at('2027-01-19T00:01'), at('2027-01-19T23:59')), 0);
assert.equal(daysBetween(at('2027-01-19T10:00'), at('2027-01-18T23:00')), -1);

assert.equal(dayKeyToMs('2027-04-26'), at('2027-04-26T00:00'));
assert.equal(dayKeyToMs('no es fecha'), null);
assert.equal(atLocalTime(at('2027-01-19T15:00'), '16:00'), at('2027-01-19T16:00'));
assert.equal(atLocalTime(at('2027-01-19T15:00'), '25:00'), null);
assert.equal(toLocalIso(at('2027-01-19T23:59') + 59_000), '2027-01-19T23:59:59-04:00');

console.log('✓ panel: el reloj de Santo Domingo, medianoche y la semana desde el lunes');

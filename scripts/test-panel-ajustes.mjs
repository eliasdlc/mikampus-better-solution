// Ajustes in words (web/src/panel/ajustes/status.ts): the state of each account
// from the sync state, where the passwords of this laptop live, and the line
// each section shows in the index. Pure; the clock is an argument.
import assert from 'node:assert/strict';

process.env.TZ = 'America/Santo_Domingo';
const s = await import('../web/src/panel/ajustes/status.ts');

const now = new Date(2027, 0, 19, 13, 50);
const at = (h, m, day = 19) => new Date(2027, 0, day, h, m).toISOString();
const src = (key, extra = {}) => ({
  key,
  label: key,
  needsPortal: false,
  needsPva: false,
  relevant: true,
  lastSuccessAt: at(13, 48),
  lastStatus: 'ok',
  error: null,
  ...extra,
});
const pva = (extra) => src('pvaGrades', { needsPva: true, ...extra });
const portal = (extra) => src('mySchedule', { needsPortal: true, ...extra });

// ── Accounts ────────────────────────────────────────────────────────────────
assert.deepEqual(s.accountState([pva(), portal()], null, 'pva'), { kind: 'ok', readAt: at(13, 48) });
assert.equal(s.accountLine(s.accountState([pva()], null, 'pva'), now, true), 'Leída hoy, 1:48 p. m.');
assert.equal(s.accountLine(s.accountState([portal({ lastSuccessAt: at(9, 5, 18) })], null, 'micampus'), now, false), 'Leído ayer, 9:05 a. m.');
assert.equal(s.accountState([pva({ lastSuccessAt: null, lastStatus: null })], null, 'pva').kind, 'never');

const gone = s.accountState([pva()], 'la PVA no está vinculada: agregá su contraseña para consultar el aula', 'pva');
assert.equal(gone.kind, 'expired', 'sin la PVA vinculada hay que entrar otra vez');
assert.equal(s.accountLine(gone, now, true), 'Se cerró la sesión. Lo último es de hoy, 1:48 p. m.', 'dice lo que sabe y no inventa cuándo venció');

const rejected = s.accountState([portal({ lastStatus: 'error', error: 'PeopleSoft rechazó ese usuario o contraseña' })], null, 'micampus');
assert.equal(rejected.kind, 'expired');
const broken = s.accountState([portal({ lastStatus: 'error', error: 'no hubo respuesta' })], null, 'micampus');
assert.equal(broken.kind, 'failing', 'una falla de red no pide entrar otra vez');
const priority = s.accountState([portal()], 'inscripción en curso', 'micampus');
assert.equal(priority.kind, 'waiting', 'una pausa por inscripción no es una sesión vencida');
assert.equal(s.accountState([portal({ relevant: false, lastStatus: 'error', error: 'login falló' })], null, 'micampus').kind, 'never', 'lo que no aplica no cuenta');

// ── Where the passwords live ────────────────────────────────────────────────
const store = (where, state, extra = {}) => ({ store: where, path: '/x/credenciales.env', keychain: { backend: 'secret-tool', state, reason: null, checkedAt: null }, pendingDelete: [], ...extra });
assert.deepEqual(s.passwordPlace(store('keychain', 'available')), { text: 'Tus contraseñas viven en el llavero del sistema, no en mikampus.', command: null });
assert.deepEqual(s.passwordPlace(store('file', 'available')), {
  text: 'Tus contraseñas están en un archivo de esta laptop, porque se guardaron antes de que mikampus usara el llavero.',
  command: 'mikampus llavero mover',
});
assert.equal(s.passwordPlace(store('file', 'off')).command, null, 'con el llavero apagado no se ofrece moverlas');
assert.match(s.passwordPlace(store('file', 'off')).text, /MIKAMPUS_KEYCHAIN=off/);
assert.match(s.passwordPlace(store('file', 'unsupported')).text, /no tiene un llavero/);
assert.equal(s.passwordPlace(store('mixed', 'locked')).command, 'mikampus llavero mover');
assert.match(s.passwordPlace(null).text, /No sé/, 'sin dato no se promete el llavero');

// ── Index lines ─────────────────────────────────────────────────────────────
const reading = (off = [], saved = true) => ({
  groups: ['schedule', 'coursework', 'payments'].map((key) => ({ key, label: key, from: 'x', on: !off.includes(key), alsoStops: [] })),
  teams: { saved, savedAt: saved ? at(9, 0) : null },
});
const ok = { kind: 'ok', readAt: at(13, 48) };
assert.deepEqual(s.connectionsLine(ok, ok, reading()), { text: 'Todo al día', asks: false });
assert.deepEqual(s.connectionsLine(ok, { kind: 'expired', readAt: null }, reading()), { text: 'Entra a MiCampus otra vez', asks: true }, 'lo que pide algo va en negrita');
assert.deepEqual(s.connectionsLine(ok, ok, reading([], false)), { text: 'Falta entrar a Teams y al correo', asks: true });
assert.deepEqual(s.connectionsLine(ok, ok, reading(['payments'])), { text: 'Al día; 1 lectura apagada', asks: false });
assert.equal(s.connectionsLine({ kind: 'failing', readAt: null }, ok, reading()).text, 'No pude leer la PVA');
const never = { kind: 'never' };
assert.equal(s.accountLine(never, new Date(), false), 'Todavía no lo he leído.', 'MiCampus es masculino');
assert.equal(s.connectionsLine(ok, { kind: 'waiting', readAt: null, why: 'inscripción' }, reading()).text, 'En pausa: MiCampus');
assert.equal(s.connectionsLine(never, ok, reading()).text, 'Todavía no he leído la PVA', 'lo que nunca se leyó no está al día');
assert.equal(s.connectionsLine(never, never, reading()).text, 'Todavía no he leído MiCampus ni la PVA');
assert.equal(s.connectionsLine(never, ok, reading(['coursework'])).text, 'Al día; 1 lectura apagada', 'la PVA apagada no se espera');

assert.deepEqual(s.cardsLine({ cards: [{ key: 'dinero', visible: true }, { key: 'notas', visible: true }, { key: 'tramites', visible: true }, { key: 'inscripcion', visible: true }] }), { text: 'Las 4 a la vista', asks: false });
assert.equal(s.cardsLine({ cards: [{ key: 'dinero', visible: true }, { key: 'notas', visible: false }, { key: 'tramites', visible: true }, { key: 'inscripcion', visible: true }] }).text, '1 oculta, 3 a la vista');

assert.equal(s.agentsLine({ areas: [{ kind: 'write', grants: { duet: { granted: true }, codex: { granted: false } } }, { kind: 'read', grants: { duet: { granted: true } } }] }).text, '1 permiso para escribir');
assert.equal(s.agentsLine({ areas: [] }).text, 'Ninguno puede escribir');

assert.deepEqual(s.dataLine({ lastSuccessfulAt: at(3, 30), due: false }, now), { text: 'Última copia hoy, 3:30 a. m.', asks: false });
assert.equal(s.dataLine({ lastSuccessfulAt: null, due: true }, now).asks, true, 'sin copia, pide una');
assert.equal(s.dataLine({ lastSuccessfulAt: at(3, 30, 17), due: true }, now).text, 'Falta la copia de hoy; la última, el dom 17 ene, 3:30 a. m.');

// ── Sizes ───────────────────────────────────────────────────────────────────
assert.equal(s.bytes(214_000_000), '214 MB');
assert.equal(s.bytes(4_200_000), '4.2 MB');
assert.equal(s.bytes(512), '512 B');
assert.equal(s.bytes(null), 'sin dato', 'un tamaño que no se sabe no es cero');

console.log('✓ panel: Ajustes dice el estado de cada cuenta, dónde viven las contraseñas y la línea de cada apartado');

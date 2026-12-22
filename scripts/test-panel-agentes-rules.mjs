// Agentes de IA in words (web/src/panel/ajustes/agentes/rules.ts) and the two
// lines of the index that come from data: what each row says about a grant, so
// the page never says more or less than the gate enforces. Pure; the clock is
// an argument.
import assert from 'node:assert/strict';

process.env.TZ = 'America/Santo_Domingo';
const r = await import('../web/src/panel/ajustes/agentes/rules.ts');
const { avisosLine } = await import('../web/src/panel/ajustes/status.ts');
const p = await import('../src/shared/permissions.ts');

const now = new Date(2027, 0, 19, 13, 50);
const at = (day, h, m) => new Date(2027, 0, day, h, m).toISOString();

// The list as the API answers it, with only what each case changes.
function list({ called = { laptop: at(19, 13, 32) }, grants = {}, phones = 1 } = {}) {
  return {
    connections: p.CONNECTIONS.map((key) => ({ key, lastCallAt: called[key] ?? null, command: null })),
    phones,
    areas: p.AREAS.map((area) => ({
      key: area.key,
      kind: area.kind,
      label: area.label,
      grants: Object.fromEntries(
        p.CONNECTIONS.map((connection) => [
          connection,
          {
            granted: false,
            expiresAt: null,
            state: 'missing',
            acts: p.areaActsOn(area.key, connection),
            usedAt: null,
            usedToday: 0,
            refusedAt: null,
            ...grants[`${connection}:${area.key}`],
          },
        ])
      ),
    })),
  };
}
const yes = { granted: true, state: 'granted' };
const writes = (day, h = 13, m = 50) => ({ ...yes, expiresAt: at(day, h, m) });
const rows = (data, connection = 'laptop', revoked = new Map()) => r.areaRows(data, connection, revoked, now);
const meta = (group, key) => group.find((row) => row.key === key)?.meta;

// ── What a "Permitir" says it allows is what the gate opens ─────────────────
// Each phrase of ALLOWS was written for these tools. When this fails, change
// the phrase in rules.ts first, then the list here.
const BEHIND = {
  laptop: {
    pva_write: ['pva_forum_reply', 'pva_save_submission', 'pva_submit_for_grading'],
    micampus_write: ['add_to_cart', 'drop_class', 'enroll_from_cart', 'sync'],
  },
  connector: {
    pva_write: ['pva_forum_new_discussion', 'pva_forum_reply', 'pva_mark_notifications_read', 'pva_message_teacher', 'pva_save_submission', 'pva_submit_for_grading'],
    micampus_write: ['micampus_add_to_cart', 'micampus_drop', 'micampus_enroll', 'micampus_remove_from_cart', 'micampus_watch'],
    calendar_reminders: ['pva_alerts'],
  },
};
const real = {
  laptop: (area) => Object.keys(p.ACTION_KIND_AREAS).filter((kind) => p.ACTION_KIND_AREAS[kind] === area).sort(),
  connector: (area) => p.toolsOfArea(area).filter((tool) => !/_actions?$/.test(tool)),
};
for (const connection of p.CONNECTIONS) {
  const acting = p.AREAS.filter((area) => area.kind === 'write' && p.areaActsOn(area.key, connection)).map((area) => area.key);
  assert.deepEqual(Object.keys(r.ALLOWS[connection]).sort(), [...acting].sort(), `${connection}: una frase por cada área que escribe`);
  for (const area of acting) assert.deepEqual(real[connection](area), BEHIND[connection][area], `${connection}, ${area}: cambió lo que permite; revisa su frase`);
}

// ── Rows ────────────────────────────────────────────────────────────────────
const usual = list({
  grants: {
    'laptop:schedule': { ...yes, usedAt: at(19, 7, 30), usedToday: 1 },
    'laptop:tasks_grades': { ...yes, usedAt: at(19, 13, 32), usedToday: 2 },
    'laptop:mail_teams': yes,
    'laptop:curriculum_enrollment': { ...yes, usedAt: at(17, 18, 5) },
    'laptop:payments': { refusedAt: at(18, 20, 10) },
    'laptop:pva_write': writes(25),
  },
});
const drawn = rows(usual);
assert.equal(meta(drawn.reads, 'schedule'), 'Hoy, 1 vez');
assert.equal(meta(drawn.reads, 'tasks_grades'), 'Hoy, 2 veces');
assert.equal(meta(drawn.reads, 'curriculum_enrollment'), 'Dom 17 ene');
assert.equal(meta(drawn.writes, 'pva_write'), 'Guarda y entrega tareas, y responde en foros. Vence en 6 días, lun 25 ene.');
assert.equal(meta(drawn.denied, 'payments'), 'Lo pidió ayer y no pudo. Hoy solo abre el texto de tus retenciones.');
assert.match(meta(drawn.denied, 'micampus_write'), /inscribe, da de baja.*; vence a los 7 días\.$/, 'lo que permite y cuánto dura, antes del clic');
const every = [...drawn.writes, ...drawn.reads, ...drawn.denied].map((row) => row.key);
for (const idle of ['mail_teams', 'mail_drafts', 'calendar_reminders', 'panel_cards']) assert.ok(!every.includes(idle), `${idle} no hace nada en la laptop: sin interruptor`);
assert.ok(rows(usual, 'connector').denied.some((row) => row.key === 'calendar_reminders'), 'por el conector sí hace algo');
const idleButHeld = rows(list({ grants: { 'laptop:mail_drafts': writes(25) } }));
assert.equal(idleButHeld.writes[0].key, 'mail_drafts', 'un permiso de escribir ya dado siempre se puede quitar');

assert.match(meta(rows(list({ grants: { 'laptop:pva_write': writes(19, 18, 0) } })).writes, 'pva_write'), /Vence hoy, 6:00 p\. m\.$/, 'el último día dice la hora');
assert.match(meta(rows(list({ grants: { 'laptop:pva_write': { state: 'expired' } } })).denied, 'pva_write'), /^Su permiso venció\. /);
assert.match(meta(rows(list({ grants: { 'laptop:pva_write': { state: 'unreadable' } } })).denied, 'pva_write'), /^El permiso guardado no se puede leer\. /);

// Revoked here: the row stays where it was and says when.
const revoked = new Map([[r.revokedKey('laptop', 'pva_write'), at(19, 13, 51)], [r.revokedKey('laptop', 'schedule'), at(19, 13, 51)]]);
const after = rows(list(), 'laptop', revoked);
assert.deepEqual(after.writes, [{ key: 'pva_write', kind: 'write', label: 'Escribir en la PVA', state: 'revoked', meta: 'Revocado hoy, 1:51 p. m. Lo que ya hizo no se deshace.' }]);
assert.equal(after.reads[0].meta, 'Revocado hoy, 1:51 p. m.');
assert.ok(!after.denied.some((row) => row.key === 'pva_write'), 'una sola vez en la página');
assert.equal(rows(list(), 'connector', revoked).writes.length, 0, 'lo revocado es de una conexión');
assert.equal(rows(usual, 'laptop', revoked).writes[0].state, 'granted', 'lo que dice el servidor gana');

// ── Connections ─────────────────────────────────────────────────────────────
assert.equal(r.connectionState(usual, 'laptop'), 'connected');
assert.equal(r.connectionState(usual, 'connector'), 'never');
assert.equal(r.connectionState(list(), 'laptop'), 'cut', 'llamó y no tiene ningún permiso');
assert.equal(r.connectionState(list({ grants: { 'laptop:mail_teams': yes } }), 'laptop'), 'cut', 'un permiso que no abre nada no es estar conectado');
assert.equal(r.firstConnection(list({ called: { laptop: at(18, 9, 0), connector: at(19, 9, 0) } })), 'connector');
assert.equal(r.firstConnection(list({ called: {} })), 'laptop');

// ── Siempre decides tú ──────────────────────────────────────────────────────
assert.match(r.writingLine(list({ phones: 0 }), 'laptop').text, /no tiene permiso, y falta un teléfono/);
assert.deepEqual(r.writingLine(list(), 'laptop'), { text: 'Ahora no puede escribir: no tiene permiso.', needsPhone: false });
const noPhone = r.writingLine(list({ phones: 0, grants: { 'laptop:pva_write': writes(25) } }), 'laptop');
assert.ok(noPhone.needsPhone && /todavía no puede escribir/.test(noPhone.text), 'con permiso y sin teléfono no se dice que escribe');
assert.match(r.writingLine(usual, 'laptop').text, /código.*--allow-actions/);
assert.match(r.writingLine(list({ phones: 0, grants: { 'connector:pva_write': writes(25) } }), 'connector').text, /no manda un código/, 'el conector nunca promete el código');

// ── The record ──────────────────────────────────────────────────────────────
const entry = (extra) => ({ id: 1, at: at(19, 13, 32), count: 1, times: [at(19, 13, 32)], what: 'call', connection: 'laptop', area: 'payments', refused: false, sentence: '', note: null, ...extra });
assert.equal(r.timesLine(entry(), now), 'hoy, 1:32 p. m.');
assert.equal(r.timesLine(entry({ count: 2, times: [at(19, 9, 18), at(19, 13, 32)] }), now), 'hoy, 9:18 a. m. y 1:32 p. m.');
assert.equal(r.timesLine(entry({ count: 3, times: [at(19, 9, 18), at(19, 10, 0), at(19, 13, 32)] }), now), 'hoy, de 9:18 a. m. a 1:32 p. m.');
assert.equal(r.timesLine(entry({ count: 14, times: Array.from({ length: 10 }, (_, i) => at(19, 13, 23 + i)) }), now), 'hoy, la última a la 1:32 p. m.', 'la primera de 14 no se sabe');
assert.equal(r.timesLine(entry({ at: at(17, 18, 5) }), now), 'dom 17 ene, 6:05 p. m.');

const asked = [entry({ id: 9, refused: true }), entry({ id: 8, refused: true }), entry({ id: 7, refused: true, area: 'schedule' }), entry({ id: 6, refused: true, area: null }), entry({ id: 5, refused: true, connection: null })];
assert.deepEqual([...r.askedFor(asked, usual)], [9], 'un solo camino por área, y ninguno a un permiso que ya tiene');
assert.equal(r.askedFor(asked, undefined).size, 0);

// ── Index ───────────────────────────────────────────────────────────────────
assert.equal(r.agentsLine(usual).text, '1 conectado; 1 permiso para escribir');
assert.equal(r.agentsLine(list({ grants: { 'laptop:schedule': yes } })).text, '1 conectado; solo lee');
assert.equal(r.agentsLine(list({ called: {}, grants: { 'laptop:schedule': yes } })).text, 'Ninguno conectado');
assert.equal(r.agentsLine(list({ called: {}, grants: { 'laptop:pva_write': writes(25), 'connector:pva_write': writes(25) } })).text, 'Ninguno conectado; 2 permisos para escribir');
assert.equal(r.agentsLine(null).text, 'Qué puede hacer cada agente');

assert.equal(avisosLine({ time: '07:00', digestEnabled: true, apartEnabled: true }).text, 'Un resumen al día, 7:00 a. m.');
assert.equal(avisosLine({ time: '07:00', digestEnabled: false, apartEnabled: true }).text, 'Resumen apagado; solo avisos aparte');
assert.equal(avisosLine({ time: '07:00', digestEnabled: false, apartEnabled: false }).text, 'Resumen y avisos aparte apagados');
assert.ok(!/7:00/.test(avisosLine(null).text), 'sin dato no hay hora');

console.log('✓ panel: Agentes de IA dice lo que la puerta deja pasar, lo que se revocó y lo que falta para escribir');

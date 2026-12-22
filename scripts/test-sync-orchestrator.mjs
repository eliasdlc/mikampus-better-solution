// El orquestador de sincronización (P1) contra una DB desechable. Lo que se
// prueba es la política, no el scraping: orden por dependencias, colapso de
// pedidos simultáneos, relevancia por momento del ciclo, prioridad de una
// inscripción en curso y reanudación tras un hueco. Ningún test abre Chromium
// ni toca PUCMM — los runners van inyectados.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-sync-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { db, logSync } = await import('../src/db.js');
const orchestrator = await import('../src/syncOrchestrator.js');

const USER = 1;
const restores = [];
const calls = [];

// Todas las fuentes quedan inyectadas: cuentan sus llamadas y registran su
// éxito en sync_log igual que lo haría el scraper real, que es de donde el
// orquestador deriva la frescura.
function stubAll({ failing = new Set() } = {}) {
  for (const source of orchestrator.SOURCES) {
    restores.push(
      orchestrator.setSourceRunner(source.key, async () => {
        calls.push(source.key);
        if (failing.has(source.key)) throw new Error(`falla simulada de ${source.key}`);
        // Las fuentes compartidas (el calendario oficial) registran su sync sin
        // usuario: el dato es institucional, no de nadie.
        logSync({ userId: source.shared ? null : USER, kind: source.key, status: 'ok' });
        return { detail: 'ok' };
      })
    );
  }
}

// Las que de verdad salen a PeopleSoft. El calendario académico NO está acá: es
// una página pública y por eso sigue funcionando sin sesión, que es justo lo
// que lo hace útil cuando la credencial venció.
const PORTAL_KEYS = orchestrator.SOURCES.filter((source) => source.needsPortal).map((source) => source.key);

function statusOf(results, key) {
  return results.find((entry) => entry.key === key);
}

try {
  // ── Orden por dependencias ────────────────────────────────────────────────
  // No es el orden del array: sale del grafo. Ciclos antes que todo lo que se
  // cuelga de la identidad de ciclo; notas antes que avance.
  const order = orchestrator.orderedSources().map((source) => source.key);
  assert.ok(order.indexOf('terms') < order.indexOf('mySchedule'), 'ciclos van antes que horario');
  assert.ok(order.indexOf('terms') < order.indexOf('cart'), 'ciclos van antes que carrito');
  assert.ok(order.indexOf('terms') < order.indexOf('enrollmentWindows'), 'ciclos van antes que ventanas');
  assert.ok(order.indexOf('grades') < order.indexOf('advisement'), 'notas van antes que avance');

  // Pedir solo una fuente arrastra sus dependencias, no la corre suelta.
  const soloAvance = orchestrator.orderedSources(['advisement']).map((source) => source.key);
  assert.deepEqual(soloAvance, ['terms', 'grades', 'advisement'], 'pedir avance arrastra ciclos y notas');

  assert.throws(() => orchestrator.orderedSources(['inventada']), /desconocida/);

  // ── Sin sesión: pausa, no error, y el dato cacheado se conserva ───────────
  restores.push(orchestrator.setSessionProbe(() => false));
  // La PVA es la otra fuente, con su propia credencial: acá se la deja
  // vinculada a propósito, para comprobar que un portal caído no la arrastra.
  restores.push(orchestrator.setPvaProbe(() => true));
  stubAll();
  const sinSesion = await orchestrator.runSync(USER, { force: true, emit: () => {} });
  const horarioPausado = statusOf(sinSesion, 'mySchedule');
  assert.equal(horarioPausado.status, 'paused', 'sin sesión el horario queda pausado');
  assert.match(horarioPausado.reason, /iniciá sesión/i, 'la pausa explica qué falta');
  assert.equal(statusOf(sinSesion, 'terms').status, 'updated', 'lo que no necesita portal sigue corriendo');
  assert.equal(calls.filter((key) => key === 'mySchedule').length, 0, 'una pausa no ejecuta la operación');

  assert.ok(
    calls.includes('academicCalendar'),
    'el calendario es público: sin sesión de PeopleSoft sigue actualizándose'
  );
  assert.equal(
    statusOf(sinSesion, 'pvaCourses').status,
    'updated',
    'la PVA tiene su propia credencial: que micampus esté caído no la puede tumbar'
  );

  // Repetir no genera un loop de reintentos contra el portal.
  const antes = calls.length;
  await orchestrator.runSync(USER, { force: true, emit: () => {} });
  assert.equal(
    calls.slice(antes).filter((key) => PORTAL_KEYS.includes(key)).length,
    0,
    'sin sesión no se martilla el portal en cada pasada'
  );

  // ── Con sesión: se ejecuta y explica qué omitió y por qué ─────────────────
  restores.push(orchestrator.setSessionProbe(() => true));
  restores.push(orchestrator.setPvaProbe(() => true));
  calls.length = 0;
  const conSesion = await orchestrator.runSync(USER, { force: true, emit: () => {} });

  // El carrito no aplica: no hay filas, ni ventana viva, ni watcher, ni disparo.
  const carrito = statusOf(conSesion, 'cart');
  assert.equal(carrito.status, 'skipped', 'fuera de inscripción el carrito no se consulta');
  assert.match(carrito.reason, /no aplica/i, 'omitir trae su razón');
  assert.ok(!calls.includes('cart'), 'una fuente irrelevante no toca el portal');

  assert.equal(statusOf(conSesion, 'mySchedule').status, 'updated');
  assert.equal(statusOf(conSesion, 'grades').status, 'updated');
  assert.equal(statusOf(conSesion, 'holds').status, 'updated');

  // ── Frescura: lo vigente no se vuelve a pedir; `force` sí lo fuerza ───────
  calls.length = 0;
  const sinForzar = await orchestrator.runSync(USER, { emit: () => {} });
  assert.equal(statusOf(sinForzar, 'mySchedule').status, 'fresh', 'dentro del TTL el horario está fresco');
  assert.ok(!calls.includes('mySchedule'), 'una fuente fresca no sale al portal');

  calls.length = 0;
  await orchestrator.runSync(USER, { force: true, emit: () => {} });
  assert.ok(calls.includes('mySchedule'), '"actualizar todo" sí fuerza lo vigente');

  // ── Diez pedidos simultáneos producen UNA operación por fuente ───────────
  calls.length = 0;
  const enParalelo = await Promise.all(
    Array.from({ length: 10 }, () => orchestrator.runSync(USER, { force: true, emit: () => {} }))
  );
  assert.equal(calls.filter((key) => key === 'grades').length, 1, 'diez componentes = una sola consulta de notas');
  assert.equal(calls.filter((key) => key === 'mySchedule').length, 1, 'diez componentes = una sola consulta de horario');
  for (const resultado of enParalelo) {
    assert.deepEqual(resultado, enParalelo[0], 'todos reciben el mismo resultado, no uno propio');
  }

  // ── Una dependencia caída no deja pasar a quien depende de ella ──────────
  while (restores.length) restores.pop()();
  calls.length = 0;
  restores.push(orchestrator.setSessionProbe(() => true));
  restores.push(orchestrator.setPvaProbe(() => true));
  stubAll({ failing: new Set(['grades']) });
  const conFallo = await orchestrator.runSync(USER, { force: true, emit: () => {} });
  assert.equal(statusOf(conFallo, 'grades').status, 'error');
  const avance = statusOf(conFallo, 'advisement');
  assert.equal(avance.status, 'blocked', 'el avance no se recalcula contra notas que no se pudieron traer');
  assert.equal(avance.blockedBy, 'grades', 'y se sabe cuál dependencia lo arrastró, no solo que se omitió');
  assert.match(avance.reason, /Notas/, 'la omisión nombra la dependencia que falló');
  assert.ok(!calls.includes('advisement'), 'una dependencia rota no ejecuta al dependiente');

  // Lo que se omite también se guarda. Antes esta rama salía sin escribir y la
  // fila conservaba el motivo de una corrida vieja: la pantalla decía "en pausa,
  // iniciá sesión" sobre una fuente que en realidad esperaba a Notas.
  const filaAvance = orchestrator.syncState(USER).sources.find((source) => source.key === 'advisement');
  assert.equal(filaAvance.lastStatus, 'blocked', 'el estado omitido se persiste, no se deja el anterior');
  assert.match(filaAvance.error, /Notas/, 'y el motivo guardado nombra a la dependencia');

  // El error queda persistido por fuente, no solo en la respuesta HTTP.
  const estadoTrasFallo = orchestrator.syncState(USER);
  const filaNotas = estadoTrasFallo.sources.find((source) => source.key === 'grades');
  assert.equal(filaNotas.lastStatus, 'error');
  assert.match(filaNotas.error, /falla simulada/);
  // El intento queda registrado, pero el éxito anterior no se pisa: los datos
  // cacheados de notas siguen siendo tan frescos como cuando llegaron.
  assert.ok(filaNotas.lastRunAt, 'el intento fallido queda registrado');
  assert.ok(filaNotas.lastSuccessAt, 'el último éxito real se conserva');

  // El invariante que importa: una fuente que NUNCA tuvo éxito no puede quedar
  // "fresca" por haber fallado. Si un fallo contara como corrida, se quedaría
  // rota todo su TTL sin reintentar nunca. Se prueba con `terms`, que no
  // escribe sync_log y por lo tanto depende solo de este bookkeeping.
  while (restores.length) restores.pop()();
  db.prepare('DELETE FROM sync_sources').run();
  db.prepare('DELETE FROM sync_log').run();
  restores.push(orchestrator.setSessionProbe(() => true));
  restores.push(orchestrator.setPvaProbe(() => true));
  stubAll({ failing: new Set(['terms']) });
  await orchestrator.runSync(USER, { force: true, emit: () => {} });
  const ciclosRotos = orchestrator.syncState(USER).sources.find((source) => source.key === 'terms');
  assert.equal(ciclosRotos.lastStatus, 'error');
  assert.equal(ciclosRotos.lastSuccessAt, null, 'un fallo no inventa un éxito');
  assert.equal(ciclosRotos.expired, true, 'una fuente que nunca funcionó sigue vencida');

  calls.length = 0;
  await orchestrator.runSync(USER, { emit: () => {} });
  assert.ok(calls.includes('terms'), 'sin force, una fuente que nunca funcionó se reintenta');

  // ── Una inscripción en curso manda sobre todo lo demás ───────────────────
  while (restores.length) restores.pop()();
  calls.length = 0;
  restores.push(orchestrator.setSessionProbe(() => true));
  restores.push(orchestrator.setPvaProbe(() => true));
  stubAll();
  // Enrollment is open, so the cart applies and only the hold can stop it.
  db.prepare(
    "INSERT INTO enrollment_windows (term_code, session, starts_at, ends_at, user_id) VALUES ('1930', 'Regular Academic Session', date('now', '-1 day'), date('now', '+5 days'), ?)"
  ).run(USER);
  db.prepare("INSERT INTO schedules (user_id, at_iso, state) VALUES (?, ?, 'submitting')").run(
    USER,
    new Date(Date.now() + 3_600_000).toISOString()
  );

  const hold = orchestrator.portalHold(USER);
  assert.match(hold, /inscripción/i, 'un submit en curso bloquea el refresh');

  const durante = await orchestrator.runSync(USER, { force: true, emit: () => {} });
  assert.equal(statusOf(durante, 'cart').status, 'paused', 'el carrito no se refresca durante un submit');
  assert.ok(!calls.includes('cart'), 'ninguna acción mutante extra llega al portal durante la inscripción');
  assert.ok(!calls.includes('mySchedule'), 'ni siquiera una lectura se encola delante del submit');
  assert.ok(
    calls.includes('academicCalendar'),
    'un fetch a una página pública no le quita el turno a la inscripción, así que no cede'
  );

  // Nothing enrolls by itself any more: a pending row from the old version
  // never fires, so even five minutes before its hour it holds nothing.
  db.prepare("UPDATE schedules SET state = 'pending', at_iso = ? WHERE user_id = ?").run(
    new Date(Date.now() + 5 * 60_000).toISOString(),
    USER
  );
  assert.equal(orchestrator.portalHold(USER), null, 'una fila programada vieja no le quita el turno a nadie');

  // The open window makes the cart relevant; the leftover row alone does not.
  const cartSource = () => orchestrator.syncState(USER).sources.find((source) => source.key === 'cart');
  assert.equal(cartSource().relevant, true, 'con la inscripción abierta el carrito importa');
  db.prepare('DELETE FROM enrollment_windows WHERE user_id = ?').run(USER);
  assert.equal(cartSource().relevant, false, 'una fila programada vieja no manda a leer el carrito');

  // ── Reanudar tras un hueco hace UNA pasada, no el replay de los ticks ────
  db.prepare('DELETE FROM schedules WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM sync_log').run();
  calls.length = 0;
  orchestrator.resetTickClock(Date.now() - 45 * 60_000);
  const mensajes = [];
  const tick = await orchestrator.syncTick(USER, { emit: (event) => mensajes.push(event) });
  assert.equal(tick.resumed, true, 'un hueco de 45 min se reconoce como reanudación');
  assert.equal(calls.filter((key) => key === 'grades').length, 1, 'reanudar consulta una vez, no una por tick perdido');
  assert.ok(
    mensajes.some((event) => /reanud/i.test(event.message ?? '')),
    'la reanudación se registra en el feed en vez de pasar callada'
  );

  // Un tick inmediatamente después no encuentra nada vencido.
  calls.length = 0;
  const seguido = await orchestrator.syncTick(USER, { emit: () => {} });
  assert.equal(seguido.ran, false, 'el tick liviano no sale al portal cuando no hay nada vencido');

  // ── Una fuente rota espera antes de volver a molestar al portal ──────────
  //
  // Vencida y rota no es lo mismo que "reintentar ya". Sin esta espera, una
  // fuente cuyo scraper dejó de encajar con PeopleSoft sale en cada tick para
  // siempre, porque la frescura mide el último éxito y ese nunca llega. Se
  // prueba con mySchedule: nadie depende de ella, así que si vuelve a salir es
  // por el tick y no arrastrada como dependencia de otra.
  while (restores.length) restores.pop()();
  db.prepare('DELETE FROM sync_sources').run();
  db.prepare('DELETE FROM sync_log').run();
  restores.push(orchestrator.setSessionProbe(() => true));
  restores.push(orchestrator.setPvaProbe(() => true));
  stubAll({ failing: new Set(['mySchedule']) });
  await orchestrator.runSync(USER, { force: true, emit: () => {} });

  const rota = orchestrator.syncState(USER).sources.find((source) => source.key === 'mySchedule');
  assert.equal(rota.expired, true, 'sigue vencida: la UI tiene que poder decirlo');
  assert.equal(rota.cooling, true, 'pero no se reintenta de inmediato');
  assert.ok(rota.retryAt, 'el estado dice cuándo se vuelve a intentar');

  calls.length = 0;
  await orchestrator.syncTick(USER, { emit: () => {} });
  assert.ok(!calls.includes('mySchedule'), 'el tick no saca al portal una fuente que acaba de fallar');

  calls.length = 0;
  const pasadaLaEspera = Date.parse(rota.retryAt) + 1_000;
  const yaNoEspera = orchestrator
    .syncState(USER, { now: pasadaLaEspera })
    .sources.find((source) => source.key === 'mySchedule');
  assert.equal(yaNoEspera.cooling, false, 'cumplida la espera, vuelve a ser candidata');
  await orchestrator.syncTick(USER, { now: pasadaLaEspera, emit: () => {} });
  assert.ok(calls.includes('mySchedule'), 'y el tick la reintenta');

  // The same wait holds for a source others depend on. Its dependents stay
  // expired and are not cooling themselves, so asking for them used to run the
  // broken one again on every tick, one PVA login a minute.
  db.prepare('DELETE FROM sync_sources').run();
  db.prepare('DELETE FROM sync_log').run();
  stubAll({ failing: new Set(['pvaIdentity']) });
  await orchestrator.runSync(USER, { force: true, emit: () => {} });
  const identidad = orchestrator.syncState(USER).sources.find((source) => source.key === 'pvaIdentity');
  assert.equal(identidad.cooling, true);
  calls.length = 0;
  for (let i = 0; i < 4; i++) await orchestrator.syncTick(USER, { emit: () => {} });
  assert.ok(!calls.includes('pvaIdentity'), 'sus dependientes no la arrastran de vuelta antes de la espera');
  await orchestrator.syncTick(USER, { now: Date.parse(identidad.retryAt) + 1_000, emit: () => {} });
  assert.ok(calls.includes('pvaIdentity'), 'y cumplida la espera se reintenta');

  // Account and evaluation ship off: built, but never scheduled until the
  // owner's first live reading takes them out of UNVERIFIED_SOURCES.
  for (const key of ['account', 'evaluations']) {
    assert.ok(orchestrator.UNVERIFIED_SOURCES[key], `${key} is named in UNVERIFIED_SOURCES with its reason`);
    assert.match(orchestrator.UNVERIFIED_SOURCES[key], /primera lectura en vivo/);
    assert.ok(!orchestrator.SOURCES.some((source) => source.key === key), `${key} is not in the registry while unverified`);
    assert.equal(orchestrator.gatedSource(key)?.needsPortal, true, `${key} exists and needs MiCampus`);
    assert.equal(orchestrator.isUnverifiedSource(key), true);
    assert.throws(() => orchestrator.orderedSources([key]), /desconocida/, `${key} cannot be asked for by a request`);
  }
  db.prepare('DELETE FROM sync_sources').run();
  calls.length = 0;
  await orchestrator.runSync(USER, { force: true, emit: () => {} });
  assert.ok(!calls.includes('account') && !calls.includes('evaluations'), 'a full sync never reaches them');
  const restore = orchestrator.liftUnverifiedSources(['account']);
  assert.equal(orchestrator.isUnverifiedSource('account'), false, 'a test can lift the gate in-process');
  restore();
  assert.equal(orchestrator.isUnverifiedSource('account'), true, 'and put it back');

  console.log(
    '✓ sync: orden por dependencias, una sola operación por fuente, relevancia por ciclo, prioridad de inscripción, reanudación sin replay y espera tras un fallo'
  );
} finally {
  while (restores.length) restores.pop()();
  orchestrator.stopSyncLoop();
  await rm(dir, { recursive: true, force: true });
}

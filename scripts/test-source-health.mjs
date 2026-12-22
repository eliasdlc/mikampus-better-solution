// A sync source that stops working is told once, with what is out of date,
// since when and what to do. First the pure rule, then the real orchestrator on
// a disposable database with stubbed runners. Nothing here reaches a platform
// or shows a real notification.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-source-health-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const { SOURCE_DESCRIPTORS, assessSources, planHealthNotice } = await import('../src/shared/sourceHealth.ts');
const { db, logSync } = await import('../src/db.js');
const orchestrator = await import('../src/syncOrchestrator.js');
const { readSourceProblems } = await import('../src/sourceHealth.js');
const { fullStatus } = await import('../src/status.js');

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-21T16:00:00Z');
const ago = (hours) => new Date(NOW - hours * HOUR).toISOString();
const BROKEN = 'El panel no está donde el recon lo dejó';
const OFFLINE = 'fn: no hubo respuesta de la PVA (fetch failed)';

// Every source is healthy except what the case overrides.
function facts(overrides = {}) {
  return SOURCE_DESCRIPTORS.map((source) => ({
    ...source,
    lastSuccessAt: ago(0.1),
    lastStatus: 'ok',
    failedAt: [],
    lastError: null,
    ...overrides[source.key],
  }));
}
const failed = (times, lastSuccessAt = ago(2), lastError = BROKEN) => ({
  lastSuccessAt,
  lastStatus: 'error',
  lastError,
  failedAt: Array.from({ length: times }, (_, index) => ago(index * 0.5)),
});
const assess = (overrides) => assessSources(facts(overrides), NOW);
const statusOf = (key, override) => assess({ [key]: override }).find((source) => source.key === key).status;
const plan = (overrides, open = {}) => planHealthNotice(assess(overrides), open, NOW);

const USER = 1;
const restores = [];
try {
  // ── The descriptors are the registry's ───────────────────────────────────
  assert.deepEqual(
    SOURCE_DESCRIPTORS.map(({ key, label, ttlMs, dependsOn, platform }) => ({
      key, label, ttlMs, dependsOn, pva: platform === 'pva', portal: platform === 'micampus',
    })).sort((a, b) => a.key.localeCompare(b.key)),
    orchestrator.SOURCES.map(({ key, label, ttlMs, dependsOn, needsPva, needsPortal }) => ({
      key, label, ttlMs, dependsOn, pva: Boolean(needsPva), portal: needsPortal,
    })).sort((a, b) => a.key.localeCompare(b.key)),
    'SOURCE_DESCRIPTORS matches SOURCES in src/syncOrchestrator.js'
  );

  // ── Thresholds ───────────────────────────────────────────────────────────
  assert.equal(statusOf('mySchedule', { lastSuccessAt: ago(23) }), 'ok', '23 h is not stale');
  assert.equal(statusOf('mySchedule', { lastSuccessAt: ago(25) }), 'stale', '25 h is stale');
  assert.equal(statusOf('pvaContents', { lastSuccessAt: ago(25) }), 'ok', 'a 24 h TTL source is not stale at 25 h');
  assert.equal(statusOf('pvaContents', { lastSuccessAt: ago(49) }), 'stale', 'it is after missing a whole cycle');
  assert.equal(statusOf('advisement', { lastSuccessAt: ago(10 * 24) }), 'ok', 'a weekly source gets two weeks');

  // ── Three failures ───────────────────────────────────────────────────────
  assert.equal(statusOf('holds', failed(2)), 'ok', 'two failures are not an incident');
  assert.equal(statusOf('holds', failed(3)), 'failing', 'three in a row are, however recent the data');
  assert.equal(
    statusOf('holds', { ...failed(3), failedAt: [ago(0.01), ago(0.02), ago(0.03)] }),
    'ok',
    'three clicks within two minutes are one failure'
  );
  assert.equal(statusOf('holds', { ...failed(3), lastSuccessAt: ago(0) }), 'ok', 'failures before a success do not count');
  assert.equal(statusOf('holds', failed(3, null)), 'failing', 'a source that never worked can be failing');

  // ── States that are not a failure ────────────────────────────────────────
  assert.equal(statusOf('holds', { lastSuccessAt: null, lastStatus: null }), 'never_synced');
  assert.equal(statusOf('cart', { ...failed(3, ago(900)), lastStatus: 'skipped' }), 'not_applicable');
  assert.equal(statusOf('pvaGrades', { lastSuccessAt: null, lastStatus: 'paused' }), 'not_applicable', 'PVA never linked');
  assert.equal(statusOf('holds', { ...failed(5), lastStatus: 'paused' }), 'ok', 'a pause does not count as failing');
  assert.equal(plan({ holds: { lastSuccessAt: null, lastStatus: null } }).notice, null);

  // ── Being off is not an incident ─────────────────────────────────────────
  assert.equal(plan({ holds: failed(1, ago(72)) }).notice, null, 'one failure after a weekend off waits for the retry');
  assert.ok(plan({ holds: failed(2, ago(72)) }).notice, 'the second one tells');

  // ── The text ─────────────────────────────────────────────────────────────
  const single = plan({ holds: failed(3, '2026-11-03 15:00:00') });
  assert.equal(single.notice.title, 'Sin actualizar: Holds');
  assert.equal(
    single.notice.body,
    'Holds: lo que ves es del 3 de noviembre. mikampus sigue probando solo. Mientras tanto, confirma lo urgente directo en MiCampus.'
  );
  assert.match(plan({ holds: failed(3, '2025-11-03 15:00:00') }).notice.body, /3 de noviembre de 2025/);

  // ── One cause, one notice ────────────────────────────────────────────────
  const pvaKeys = SOURCE_DESCRIPTORS.filter((source) => source.platform === 'pva').map((source) => source.key);
  const everyPva = (facts) => Object.fromEntries(pvaKeys.map((key) => [key, facts]));
  const expired = plan(everyPva({ lastSuccessAt: ago(60), lastStatus: 'paused' }));
  assert.equal(expired.notice.title, 'La PVA necesita que entres de nuevo');
  assert.equal(expired.notice.body.split('\n').length, 1, 'the whole PVA is one incident');
  assert.match(expired.notice.body, /vuelve a entrar/);

  const offline = plan({ pvaCalendar: failed(3, ago(2), OFFLINE), pvaGrades: failed(2, ago(2), OFFLINE) });
  assert.equal(offline.notice.title, 'mikampus no logra leer la PVA');
  const spread = plan({ pvaCalendar: failed(4, ago(2), OFFLINE), pvaGrades: failed(3, ago(2), OFFLINE) }, offline.open);
  assert.equal(spread.notice, null, 'a source that joins an open outage says nothing');

  const blocked = { lastSuccessAt: ago(400), lastStatus: 'blocked', failedAt: [], lastError: null };
  const chain = plan({ grades: failed(3, ago(50)), advisement: blocked });
  assert.match(chain.notice.body, /^Notas y Avance: /, 'a blocked source travels with the one that broke');

  // ── A different next step is told, an outage on top is not ───────────────
  assert.equal(plan({ holds: failed(4, ago(30), 'net::ERR_TIMED_OUT') }, single.open).notice, null);
  const relogin = plan({ holds: { lastSuccessAt: ago(48), lastStatus: 'paused' } }, single.open);
  assert.equal(relogin.notice.title, 'MiCampus necesita que entres de nuevo');

  // ── First start with old damage: one notice for everything ───────────────
  const flood = plan({
    ...everyPva({ lastSuccessAt: ago(1000), lastStatus: 'paused' }),
    holds: failed(9, ago(1000)),
    grades: failed(9, ago(1000)),
    academicCalendar: failed(9, ago(1000), 'fetch failed'),
  });
  assert.equal(flood.notice.title, 'Hay datos sin actualizar');
  assert.equal(flood.notice.body.split('\n').length, 4, 'one line per cause');

  // ── The real orchestrator ────────────────────────────────────────────────
  const failing = new Map();
  for (const { key, shared } of orchestrator.SOURCES) {
    restores.push(
      orchestrator.setSourceRunner(key, async () => {
        if (failing.has(key)) throw new Error(failing.get(key));
        logSync({ userId: shared ? null : USER, kind: key, status: 'ok' });
        return { detail: 'ok' };
      })
    );
  }
  let session = true;
  let pva = true;
  restores.push(orchestrator.setSessionProbe(() => session), orchestrator.setPvaProbe(() => pva));

  const notices = [];
  const tick = () =>
    orchestrator.syncTick(USER, { emit: (event) => event.type === 'notice' && notices.push(event) });
  // Time passes by aging what is stored; runSync reads the real clock.
  const age = (hours) => {
    const shift = `-${Math.round(hours * 3600)} seconds`;
    db.prepare('UPDATE sync_log SET finished_at = datetime(finished_at, ?)').run(shift);
    db.prepare(
      `UPDATE sync_sources SET last_run_at = datetime(last_run_at, ?),
         last_success_at = strftime('%Y-%m-%dT%H:%M:%SZ', last_success_at, ?)`
    ).run(shift, shift);
  };

  pva = false;
  await tick();
  age(100);
  await tick();
  assert.deepEqual(notices, [], 'a first start without the PVA linked says nothing');
  pva = true;
  await tick();

  failing.set('grades', BROKEN);
  for (let run = 1; run <= 3; run += 1) {
    age(1.1);
    await tick();
    assert.equal(notices.length, run === 3 ? 1 : 0, `failure ${run} of 3`);
  }
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM sync_log WHERE kind = 'grades' AND status = 'error'").get().n,
    3,
    'each failed run leaves one row'
  );
  assert.match(notices[0].title, /Notas/);
  assert.deepEqual(readSourceProblems(USER).map((problem) => problem.key), ['grades']);
  assert.equal(fullStatus(USER).sourceProblems[0].status, 'failing');

  for (let run = 0; run < 5; run += 1) {
    age(1.1);
    await tick();
  }
  assert.equal(notices.length, 1, 'more ticks repeat nothing');

  // A restarted agent is a new process over the same database.
  const restarted = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { checkSourceHealth } = await import(${JSON.stringify(new URL('../src/sourceHealth.js', import.meta.url).href)});
       console.log(JSON.stringify(checkSourceHealth(1, { emit() {} })));`,
    ],
    { env: process.env, encoding: 'utf8' }
  );
  assert.equal(restarted.trim().split('\n').at(-1), 'null', 'a restart repeats nothing');

  // The MCP reads the same verdict through its own read-only connection.
  const { READ_TOOLS } = await import('../src/mcp/tools.js');
  const overview = READ_TOOLS.find((tool) => tool.name === 'get_overview').run({ now: new Date() }).payload;
  assert.deepEqual(overview.data.sourceProblems.map((problem) => problem.key), ['grades']);
  assert.ok(overview.warnings.some((warning) => warning.kind === 'fuente_atrasada' && /Notas/.test(warning.detail)));
  (await import('../src/mcp/db.js')).closeReadDb();

  failing.clear();
  age(1.1);
  await tick();
  assert.equal(notices.length, 1, 'recovery is quiet');
  assert.deepEqual(readSourceProblems(USER), []);

  failing.set('grades', BROKEN);
  for (let run = 0; run < 3; run += 1) {
    age(1.1);
    await tick();
  }
  assert.equal(notices.length, 2, 'the next incident is told again');
  failing.clear();
  age(1.1);
  await tick();

  // The minutes before an enrollment belong to the enrollment.
  session = false;
  age(60);
  db.prepare("INSERT INTO schedules (user_id, at_iso, state) VALUES (?, ?, 'submitting')").run(USER, new Date().toISOString());
  await tick();
  assert.equal(notices.length, 2, 'nothing is told during the priority window');
  db.prepare('DELETE FROM schedules').run();
  await tick();
  assert.equal(notices.length, 3);
  assert.equal(notices[2].title, 'MiCampus necesita que entres de nuevo');
} finally {
  while (restores.length) restores.pop()();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ source health: thresholds, three failures, one notice per incident across restarts, grouping and quiet recovery');

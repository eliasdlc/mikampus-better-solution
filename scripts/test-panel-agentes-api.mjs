// What Ajustes, Agentes de IA needs from the API besides the grants: when each
// connection last called, what each area was used for, whether an area does
// anything on a connection, the phone that gets the code, disconnecting, and
// undoing a revoke. The undo is the delicate one: it gives back the grant that
// was there, with its old expiry, and never a day more.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-agentes-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.MIKAMPUS_AGENT_TOKEN = 'agente-'.repeat(6);
process.env.MIKAMPUS_VAPID_PUBLIC = '';
process.env.MIKAMPUS_VAPID_PRIVATE = '';
process.env.MIKAMPUS_SILENT = '1';

const express = (await import('express')).default;
const { db, clearPersonalData } = await import('../src/db.js');
const { recordAgentEvent } = await import('../src/agentLog.js');
const { grantPermission, listPermissions, revokePermission } = await import('../src/permissions.js');
const { createAgentLogRouter, createPermissionsRouter } = await import('../src/permissionsApi.js');
const { AREAS, TOOL_AREAS, WRITE_GRANT_TTL_MS, areaActsOn } = await import('../src/shared/permissions.ts');
const { createMcpServer, registerActions, registerWrites } = await import('../src/mcp/server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

const USER = 1;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
db.exec("INSERT OR IGNORE INTO users (id, portal_username) VALUES (1, 'estudiante.prueba')");

// 1:00 p. m. of today in Santo Domingo, so "today" never crosses midnight.
let now = Math.floor(Date.now() / DAY) * DAY + 17 * HOUR;
db.prepare('UPDATE agent_grant SET granted_at = ?').run(now - 10 * DAY);

const app = express();
app.use((req, res, next) => {
  req.userId = USER;
  next();
});
app.use('/permisos', createPermissionsRouter({ clock: () => now }));
app.use('/registro', createAgentLogRouter({ clock: () => now }));
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const ask = async (method, route, headers = {}) => {
  const response = await fetch(base + route, { method, headers });
  return { status: response.status, body: await response.json() };
};
const grantOf = (body, connection, area) => body.areas.find((entry) => entry.key === area).grants[connection];
const rowOf = (connection, area) =>
  db.prepare('SELECT granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = ? AND area = ?').get(USER, connection, area);
const called = (at, row) => recordAgentEvent(USER, { what: 'call', outcome: 'allowed', ...row }, { now: at });

try {
  // ── A connection nobody used is not connected ──
  let { body } = await ask('GET', '/permisos');
  assert.deepEqual(body.connections.map((entry) => [entry.key, entry.lastCallAt]), [['laptop', null], ['connector', null]]);
  assert.match(body.connections[0].command, /^claude mcp add .*-s user mikampus -- node .*mcp[/\\]stdio\.js"?$/, 'the line that connects it, with the real path');
  assert.equal(body.connections[1].command, null, 'the connector has no one line to paste');

  // ── What each area was used for ──
  called(now - 3 * DAY, { connection: 'laptop', tool: 'get_overview', area: 'curriculum_enrollment' });
  called(now - 4 * HOUR, { connection: 'laptop', tool: 'get_pending', area: 'tasks_grades' });
  called(now - HOUR, { connection: 'laptop', tool: 'get_academics', area: 'tasks_grades' });
  called(now - DAY, { connection: 'laptop', tool: 'sync_now', area: 'payments', outcome: 'refused', reason: 'missing' });
  called(now - 2 * HOUR, { connection: 'laptop', tool: 'pva_alerts', area: null, outcome: 'refused', reason: 'missing_token' });
  ({ body } = await ask('GET', '/permisos'));
  assert.equal(body.connections[0].lastCallAt, new Date(now - HOUR).toISOString());
  assert.equal(body.connections[1].lastCallAt, null, 'one connection never speaks for the other');
  const tasks = grantOf(body, 'laptop', 'tasks_grades');
  assert.deepEqual([tasks.usedAt, tasks.usedToday, tasks.refusedAt], [new Date(now - HOUR).toISOString(), 2, null]);
  const curriculum = grantOf(body, 'laptop', 'curriculum_enrollment');
  assert.deepEqual([curriculum.usedAt, curriculum.usedToday], [new Date(now - 3 * DAY).toISOString(), 0]);
  const payments = grantOf(body, 'laptop', 'payments');
  assert.deepEqual([payments.usedAt, payments.refusedAt], [null, new Date(now - DAY).toISOString()]);
  assert.equal(grantOf(body, 'connector', 'tasks_grades').usedAt, null);

  // ── The phone that gets the code ──
  assert.equal(body.phones, 0, 'without the push keys no phone gets a code');

  // ── Undoing a revoke gives back exactly what was there ──
  const undo = (area, connection = 'laptop') => ask('POST', `/permisos/${connection}/${area}/deshacer`);
  assert.equal((await undo('pva_write')).status, 409, 'nothing was revoked');
  assert.equal(rowOf('laptop', 'pva_write'), undefined);

  await ask('PUT', '/permisos/laptop/pva_write');
  const given = { ...rowOf('laptop', 'pva_write') };
  assert.equal(given.expires_at, now + WRITE_GRANT_TTL_MS);
  now += 2 * DAY;
  const revoked = await ask('DELETE', '/permisos/laptop/pva_write');
  assert.equal(grantOf(revoked.body, 'laptop', 'pva_write').granted, false);
  now += HOUR;
  const back = await undo('pva_write');
  assert.equal(back.status, 200);
  assert.deepEqual({ ...rowOf('laptop', 'pva_write') }, given, 'the old dates, not 7 new days');
  assert.equal(grantOf(back.body, 'laptop', 'pva_write').expiresAt, new Date(given.expires_at).toISOString());
  assert.equal((await ask('GET', '/registro?limit=1')).body.entries[0].what, 'granted', 'the record says it was given back');
  assert.equal((await undo('pva_write')).status, 409, 'an undo works once');

  // Repeating revoke and undo never moves the expiry.
  for (let i = 0; i < 3; i += 1) {
    now += HOUR;
    await ask('DELETE', '/permisos/laptop/pva_write');
    now += HOUR;
    assert.equal((await undo('pva_write')).status, 200);
  }
  assert.equal(rowOf('laptop', 'pva_write').expires_at, given.expires_at);

  // Reading comes back too, without an expiry.
  const reading = { ...rowOf('laptop', 'schedule') };
  await ask('DELETE', '/permisos/laptop/schedule');
  now += 1000;
  assert.equal((await undo('schedule')).status, 200);
  assert.deepEqual({ ...rowOf('laptop', 'schedule') }, reading);

  // What expired in between does not come back.
  await ask('DELETE', '/permisos/laptop/pva_write');
  const before = now;
  now = given.expires_at + 1;
  const late = await undo('pva_write');
  assert.equal(late.status, 409);
  assert.match(late.body.error, /venció/);
  assert.equal(rowOf('laptop', 'pva_write'), undefined);
  now = before;

  // A later change, here or in the terminal, ends the undo.
  await ask('PUT', '/permisos/laptop/pva_write');
  now += HOUR;
  await ask('DELETE', '/permisos/laptop/pva_write');
  now += HOUR;
  grantPermission(USER, 'laptop', 'pva_write', { now, actor: 'cli' });
  assert.equal((await undo('pva_write')).status, 409, 'it does not replace a newer grant');
  assert.equal(rowOf('laptop', 'pva_write').granted_at, now);
  now += HOUR;
  revokePermission(USER, 'laptop', 'pva_write', { now, actor: 'cli' });
  assert.equal((await undo('pva_write')).status, 409, 'a revoke in the terminal is not undone by an older one here');
  assert.equal(rowOf('laptop', 'pva_write'), undefined);

  // One connection's undo is not the other's, and an agent has none.
  await ask('DELETE', '/permisos/laptop/schedule');
  assert.equal((await undo('schedule', 'connector')).status, 409);
  assert.equal((await ask('POST', '/permisos/laptop/schedule/deshacer', { 'x-mikampus-agent-token': 'x' })).status, 403);
  assert.equal((await undo('todo')).status, 400);
  assert.equal((await undo('schedule', 'telefono')).status, 400);
  assert.equal((await undo('schedule')).status, 200);

  // ── Disconnecting ──
  now += HOUR;
  await ask('PUT', '/permisos/laptop/micampus_write');
  const held = db.prepare("SELECT area, granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = 'laptop' ORDER BY area").all(USER).map((row) => ({ ...row }));
  const others = db.prepare("SELECT COUNT(*) AS n FROM agent_grant WHERE connection = 'connector'").get().n;
  now += HOUR;
  assert.equal((await ask('DELETE', '/permisos/laptop', { 'x-mikampus-agent-token': 'x' })).status, 403);
  const gone = await ask('DELETE', '/permisos/laptop');
  assert.equal(gone.status, 200);
  assert.deepEqual([...gone.body.revoked].sort(), held.map((row) => row.area), 'it names what it took back');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agent_grant WHERE connection = 'laptop'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agent_grant WHERE connection = 'connector'").get().n, others, 'the other one keeps its own');
  assert.equal((await ask('DELETE', '/permisos/telefono')).status, 400);
  now += 1000;
  for (const area of gone.body.revoked) assert.equal((await undo(area)).status, 200);
  assert.deepEqual(
    db.prepare("SELECT area, granted_at, expires_at FROM agent_grant WHERE user_id = ? AND connection = 'laptop' ORDER BY area").all(USER).map((row) => ({ ...row })),
    held,
    'undoing it gives back every grant as it was'
  );

  // ── Erasing the data leaves nothing to undo ──
  now += HOUR;
  await ask('DELETE', '/permisos/laptop/schedule');
  clearPersonalData(USER);
  assert.equal((await undo('schedule')).status, 409, 'a new account does not get the grants of the old one');
  assert.equal(listPermissions(USER, { now }).areas.some((area) => area.grants.laptop.granted), false);

  // ── An area acts on a connection when some tool of its lanes needs it ──
  const lanes = { laptop: registerActions, connector: registerWrites };
  for (const [connection, register] of Object.entries(lanes)) {
    const mcp = createMcpServer({ connection, allowActions: connection === 'laptop', allowWrites: connection === 'connector' });
    await register(mcp);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-agentes', version: '1.0.0' });
    await Promise.all([mcp.connect(serverSide), client.connect(clientSide)]);
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    await client.close();
    // The action lane takes the area of its ticket: both that write on a portal.
    const needed = new Set([...tools.map((tool) => TOOL_AREAS[tool]), ...(connection === 'laptop' ? ['pva_write', 'micampus_write'] : [])]);
    // Payments has no tool of its own: it decides the text of the holds.
    needed.add('payments');
    assert.deepEqual(AREAS.filter((area) => areaActsOn(area.key, connection)).map((area) => area.key), AREAS.map((area) => area.key).filter((key) => needed.has(key)), connection);
  }
  ({ body } = await ask('GET', '/permisos'));
  assert.equal(grantOf(body, 'connector', 'calendar_reminders').acts, true);
  assert.equal(grantOf(body, 'laptop', 'calendar_reminders').acts, false, 'no tool of this laptop changes the notices');
  assert.equal(grantOf(body, 'connector', 'mail_drafts').acts, false);

  console.log('✓ agentes: deshacer devuelve la fecha vieja y ni un día más, desconectar quita todo, y cada área dice si sirve de algo');
} finally {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(dir, { recursive: true, force: true });
}

// The student's grants hold in every lane that writes, not only in the MCP gate.
//
// The write lane inside the agent judges the connection that calls it; the
// action lane judges a ticket by its kind and only reaches the routes it needs.
// No network: a temporary database, an Express app of its own and a fake fetch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-lanes-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.MIKAMPUS_AGENT_TOKEN = 'agente-'.repeat(6);
process.env.MIKAMPUS_SILENT = '1';
fs.mkdirSync(process.env.MIKAMPUS_RUNTIME_DIR, { recursive: true });

const { db } = await import('../src/db.js');
db.exec("INSERT OR IGNORE INTO users (id, portal_username) VALUES (1, 'estudiante.prueba')");
const express = (await import('express')).default;
const { writeCredential } = await import('../src/credentialStore.js');
const { grantPermission, revokePermission } = await import('../src/permissions.js');
const lane = await import('../src/writeLane.js');
const { alertPrefs } = await import('../src/moodle/alerts.js');
const { SOURCES, setSourceRunner } = await import('../src/syncOrchestrator.js');
const gate = await import('../src/mcp/permissions.js');
const actions = await import('../src/mcp/actions.js');
const { createMcpServer, registerActions, registerWrites } = await import('../src/mcp/server.js');
const { actionPayloadSchema } = await import('../src/shared/mcp.ts');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

const USER = 1;
writeCredential({ username: '2051-0000', password: 'clave-de-prueba' });
const synced = [];
for (const source of SOURCES) setSourceRunner(source.key, async () => (synced.push(source.key), { detail: 'stub' }));

const app = express();
app.use('/api/agente', lane.createWriteLaneRouter());
const laneServer = http.createServer(app);
await new Promise((resolve) => laneServer.listen(0, '127.0.0.1', resolve));
const port = laneServer.address().port;
fs.writeFileSync(
  path.join(process.env.MIKAMPUS_RUNTIME_DIR, 'agent.lock.json'),
  JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString() })
);

async function post(route, body, connection) {
  const headers = { 'content-type': 'application/json', 'x-mikampus-agent-token': process.env.MIKAMPUS_AGENT_TOKEN };
  if (connection !== undefined) headers['x-mikampus-connection'] = connection;
  const response = await fetch(`http://127.0.0.1:${port}/api/agente${route}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

async function connect(connection) {
  const server = createMcpServer({ connection, allowActions: true, allowWrites: true });
  await registerWrites(server);
  await registerActions(server);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-lanes', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, close: () => Promise.all([client.close(), server.close()]) };
}

const textOf = (result) => result.content?.[0]?.text ?? '';
const failures = [];
async function check(name, run) {
  try {
    await run();
  } catch (error) {
    failures.push(`${name}: ${error.message.split('\n')[0]}`);
  }
}

const alerts = { kind: 'pva_alerts', args: { enabled: true } };

try {
  // ── The write lane judges by itself ──
  await check('lane: no grant, no preview', async () => {
    const refused = await post('/prepare', alerts, 'laptop');
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /calendar_reminders/);
    assert.match(refused.body.error, /mikampus permisos dar laptop/);
  });
  grantPermission(USER, 'laptop', 'calendar_reminders');
  await check('lane: a missing or unknown connection is refused', async () => {
    for (const connection of [undefined, '', 'telefono', '__proto__', 'laptop, connector']) {
      for (const [route, body] of [['/prepare', alerts], ['/sync', { datasets: ['mySchedule'] }], ['/foro/discusiones', { forumId: 1 }]]) {
        assert.equal((await post(route, body, connection)).status, 403, `${route} from ${connection}`);
      }
    }
    assert.deepEqual(synced, [], 'nothing was read from the platforms');
  });
  await check('lane: a connection gets only its own grants', async () => {
    assert.equal((await post('/prepare', alerts, 'laptop')).status, 200);
    assert.equal((await post('/prepare', alerts, 'connector')).status, 403);
  });
  await check('lane: a revoke before /execute stops it and voids the token', async () => {
    const before = alertPrefs();
    const { body } = await post('/prepare', { ...alerts, args: { enabled: !before.enabled } }, 'laptop');
    assert.ok(body.confirmToken);
    const execute = { kind: 'pva_alerts', args: { enabled: !before.enabled }, confirmToken: body.confirmToken };
    revokePermission(USER, 'laptop', 'calendar_reminders');
    assert.equal((await post('/execute', execute, 'laptop')).status, 403);
    assert.deepEqual(alertPrefs(), before, 'nothing changed');
    grantPermission(USER, 'laptop', 'calendar_reminders');
    const again = await post('/execute', execute, 'laptop');
    assert.notEqual(again.status, 200, 'the token died with the refusal');
    assert.match(again.body.error, /desconocido o ya usado/);
    assert.deepEqual(alertPrefs(), before);
  });
  await check('lane: /sync needs the area of every source it refreshes', async () => {
    revokePermission(USER, 'laptop', 'tasks_grades');
    const refused = await post('/sync', { datasets: ['grades'] }, 'laptop');
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /tasks_grades/);
    assert.equal((await post('/foro/discusiones', { forumId: 1 }, 'laptop')).status, 403);
    assert.deepEqual(synced, []);
    grantPermission(USER, 'laptop', 'tasks_grades');
    assert.equal((await post('/sync', { datasets: ['grades'] }, 'laptop')).status, 200);
    assert.equal((await post('/foro/discusiones', { forumId: 1 }, 'laptop')).status, 404, 'allowed, and that forum does not exist');
  });
  await check('lane: the MCP says which connection it is', async () => {
    const laptop = await connect('laptop');
    const result = await laptop.client.callTool({ name: 'pva_alerts', arguments: { enabled: true } });
    assert.equal(result.isError, undefined, textOf(result));
    const sync = await laptop.client.callTool({ name: 'sync_now', arguments: { datasets: ['grades'] } });
    assert.equal(sync.isError, undefined, textOf(sync));
    await laptop.close();
  });

  // ── The action lane judges a ticket by its kind ──
  const ticketColumns = db.prepare('PRAGMA table_info(mcp_action_tickets)').all();
  const ticket = (id, kind) => {
    const known = { id, kind, summary: 'Ticket de prueba', state: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString() };
    const row = {};
    for (const column of ticketColumns) {
      if (Object.hasOwn(known, column.name)) row[column.name] = known[column.name];
      else if (column.notnull && column.dflt_value === null) row[column.name] = column.type === 'TEXT' ? '{}' : 0;
    }
    const keys = Object.keys(row);
    db.prepare(`INSERT INTO mcp_action_tickets (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row));
  };
  await check('tickets: confirm and cancel take the area of the ticket', async () => {
    grantPermission(USER, 'laptop', 'micampus_write');
    revokePermission(USER, 'laptop', 'pva_write');
    ticket('t-pva', 'pva_forum_reply');
    const laptop = await connect('laptop');
    for (const name of ['confirm_action', 'cancel_action']) {
      const result = await laptop.client.callTool({ name, arguments: { ticketId: 't-pva' } });
      assert.equal(result.isError, true, `${name} is refused`);
      assert.match(textOf(result), /\(pva_write\)/, `${name} names the area of the ticket: ${textOf(result)}`);
    }
    assert.equal(db.prepare("SELECT state FROM mcp_action_tickets WHERE id = 't-pva'").get().state, 'pending', 'the ticket is untouched');
    await laptop.close();
  });

  // ── The action lane reaches only its routes ──
  await check('action lane: only its own routes go out', async () => {
    const sent = [];
    const fakeFetch = async (url) => (sent.push(new URL(url).pathname), new Response('{}', { status: 200 }));
    const credentials = { token: 'sesion', csrf: 'csrf' };
    const send = (route) => actions.callAgent('http://127.0.0.1:1', route, {}, credentials, fakeFetch);
    const allowed = [
      '/api/my-schedule/sync',
      '/api/cart/sync',
      '/api/grades/sync',
      '/api/pensum/sync',
      '/api/holds/sync',
      '/api/enrollment-windows/sync',
      '/api/search/add',
      '/api/enroll',
      '/api/my-schedule/drop',
      '/api/pva/foro/responder',
      '/api/pva/tarea/900/guardar',
      '/api/pva/tarea/900/entregar',
    ];
    for (const route of allowed) await send(route);
    assert.deepEqual(sent, allowed);
    for (const route of [
      '/api/agentes/permisos/laptop/payments',
      '/api/agentes/registro',
      '/api/AGENTES/permisos/laptop/payments',
      '/api/enroll/../agentes/permisos/laptop/payments',
      '/api/enroll?x=1',
      '/api/enroll/',
      '/api/pva/tarea/900/guardar/../../../agentes/permisos',
      '/api/pva/tarea/x/guardar',
      '/api/pva/tarea/900/guardar\n',
      '//otro.example/api/enroll',
      '/api/account',
    ]) {
      await assert.rejects(send(route), /solo el estudiante/, `${JSON.stringify(route)} does not go out`);
    }
    assert.equal(sent.length, allowed.length, 'no refused route reached fetch');
  });

  // ── A name that every object has is not a tool, a source or a kind ──
  await check('names: __proto__ and constructor are unknown everywhere', async () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      assert.equal(gate.areasForCall(name), null, `tool ${name}`);
      assert.equal(gate.areasForCall('propose_action', { payload: { kind: name } }), null, `ticket kind ${name}`);
      assert.equal(gate.areasForCall('confirm_action', { ticketId: 'x' }, { ticketKind: () => name }), null, `stored kind ${name}`);
      assert.throws(() => gate.areasForCall('sync_now', { datasets: [name] }), /no existe o no tiene un área/, `source ${name}`);
      await assert.rejects(lane.prepareAction({ userId: USER }, name, {}), (error) => error.status === 404, `lane kind ${name}`);
      const viaHttp = await post('/prepare', { kind: name, args: {} }, 'laptop');
      assert.equal(viaHttp.status, 404);
      assert.equal(actionPayloadSchema.safeParse({ kind: name }).success, false);
    }
  });

  // ── A database that is not ready is not a no of the student ──
  await check('not updated yet: the message says to open mikampus', async () => {
    db.exec('ALTER TABLE agent_grant RENAME TO agent_grant_aside');
    try {
      const { allowed, message } = gate.checkToolCall({ connection: 'laptop', name: 'get_schedule' });
      assert.equal(allowed, false);
      assert.match(message, /Abre mikampus una vez/);
      assert.doesNotMatch(message, /no tiene permiso|Solo el estudiante/);
      const viaLane = await post('/prepare', alerts, 'laptop');
      assert.equal(viaLane.status, 403);
      assert.match(viaLane.body.error, /Abre mikampus una vez/);
    } finally {
      db.exec('ALTER TABLE agent_grant_aside RENAME TO agent_grant');
    }
  });
  await check('a grant that cannot be read asks for it again', async () => {
    db.exec("UPDATE agent_grant SET granted_at = 'ayer' WHERE connection = 'laptop' AND area = 'schedule'");
    const { allowed, message } = gate.checkToolCall({ connection: 'laptop', name: 'get_schedule' });
    assert.equal(allowed, false);
    assert.match(message, /no se puede leer/);
    assert.match(message, /mikampus permisos dar laptop schedule/);
  });

  assert.deepEqual(failures, [], `\n${failures.join('\n')}`);
  console.log('✓ permisos en los carriles: el agente juzga cada conexión, un ticket vale por su tipo, solo salen las rutas del carril y un nombre raro no es una herramienta');
} finally {
  await new Promise((resolve) => laneServer.close(resolve));
  db.close();
  await rm(dir, { recursive: true, force: true });
}

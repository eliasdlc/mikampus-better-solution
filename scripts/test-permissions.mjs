// What an AI agent may do, by area and by the student (docs/permisos-de-agentes.md).
//
// No network, no portal: a temporary database, the MCP server in memory, and
// the permissions router in an Express app of its own. What is checked: every
// registered tool has exactly one area; the first run keeps the reading areas
// but no writing one; the grant rule fails closed; the gate runs on every call
// and its refusal names the area; only the student's session reaches the
// grants, never an MCP tool or the agent token; and the CLI says the same.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-permissions-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.MIKAMPUS_AGENT_TOKEN = 'agente-'.repeat(6);
process.env.MIKAMPUS_SILENT = '1';

const { db, clearPersonalData } = await import('../src/db.js');
db.exec("INSERT OR IGNORE INTO users (id, portal_username) VALUES (1, 'estudiante.prueba')");
db.exec("INSERT INTO profile (user_id, career, pensum_no, cohort_start_term) VALUES (1, 'ICC', '2020', 'Septiembre de 2051')");

const shared = await import('../src/shared/permissions.ts');
const { AREAS, AREA_KEYS, CONNECTIONS, DEFAULT_GRANTED_AREAS, TOOL_AREAS, SYNC_SOURCE_AREAS, ACTION_KIND_AREAS, WRITE_GRANT_TTL_MS, judgeGrant } = shared;
const { grantPermission, listPermissions, revokePermission, runPermissionsCommand } = await import('../src/permissions.js');
const { createPermissionsRouter } = await import('../src/permissionsApi.js');
const { areasForCall, checkToolCall, onDecision } = await import('../src/mcp/permissions.js');
const { createMcpServer, registerActions, registerWrites } = await import('../src/mcp/server.js');
const { READ_ALLOWLIST } = await import('../src/mcp/allowlist.js');
const { readRows } = await import('../src/mcp/db.js');
const { assertAgentRoute } = await import('../src/mcp/actions.js');
const { SOURCES } = await import('../src/syncOrchestrator.js');
const { ACTION_KINDS } = await import('../src/shared/mcp.ts');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

const USER = 1;
const DAY = 24 * 60 * 60 * 1000;

async function connect(options) {
  const server = createMcpServer(options);
  const writes = await registerWrites(server);
  const actions = await registerActions(server);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-permissions', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, server, writes, actions };
}

const textOf = (result) => result.content?.[0]?.text ?? '';

let httpServer;
try {
  // ── R1: every registered tool belongs to exactly one area ──
  const { client, server, writes, actions } = await connect({ connection: 'laptop', allowActions: true, allowWrites: true });
  const { tools } = await client.listTools();
  const registered = tools.map((tool) => tool.name);
  assert.ok(writes.length > 0 && actions.length > 0, 'the three lanes are registered');
  for (const name of registered) {
    assert.ok(Object.hasOwn(TOOL_AREAS, name), `${name} has no permission area: add it to TOOL_AREAS in src/shared/permissions.ts`);
    assert.ok(AREA_KEYS.includes(TOOL_AREAS[name]), `${name} points to an area that does not exist`);
  }
  for (const name of Object.keys(TOOL_AREAS)) {
    assert.ok(registered.includes(name), `TOOL_AREAS lists ${name}, which no lane registers`);
  }
  for (const source of SOURCES) assert.ok(SYNC_SOURCE_AREAS[source.key], `the sync source ${source.key} has no area`);
  for (const kind of ACTION_KINDS) assert.ok(ACTION_KIND_AREAS[kind], `the action kind ${kind} has no area`);
  assert.equal(AREAS.filter((area) => area.kind === 'read').length, 5);
  assert.equal(AREAS.filter((area) => area.kind === 'write').length, 5);
  // Areas with no tool today exist and say so.
  const listed = listPermissions(USER);
  for (const key of ['mail_teams', 'payments', 'mail_drafts', 'panel_cards']) {
    const area = listed.areas.find((entry) => entry.key === key);
    assert.deepEqual(area.tools, [], `${key} has no tool today`);
    assert.match(area.note, /Todavía ninguna herramienta/);
  }
  // No tool touches the grants.
  for (const name of registered) assert.ok(!/permis|grant/i.test(name), `${name} looks like a permissions tool`);

  // ── R2: the first run keeps what works, and nothing that writes ──
  const seeded = db.prepare('SELECT connection, area, expires_at FROM agent_grant WHERE user_id = ? ORDER BY connection, area').all(USER);
  assert.deepEqual(
    seeded.map((row) => `${row.connection}:${row.area}`),
    [...CONNECTIONS].sort().flatMap((connection) => [...DEFAULT_GRANTED_AREAS].sort().map((area) => `${connection}:${area}`)),
    'reading areas for both connections'
  );
  assert.ok(!seeded.some((row) => row.area === 'payments'), 'payments starts off');
  assert.ok(seeded.every((row) => row.expires_at === null), 'reading never expires');
  assert.ok(!seeded.some((row) => AREAS.find((area) => area.key === row.area).kind === 'write'), 'every writing area starts off');

  // ── The grant rule fails closed ──
  const now = Date.now();
  const row = (area, connection, grantedAt, expiresAt) => ({ area, connection, granted_at: grantedAt, expires_at: expiresAt });
  assert.equal(judgeGrant(null, 'schedule', 'laptop', now).granted, false, 'missing');
  assert.equal(judgeGrant(row('schedule', 'laptop', now - DAY, null), 'schedule', 'laptop', now).granted, true);
  assert.equal(judgeGrant(row('schedule', 'laptop', now - 400 * DAY, null), 'schedule', 'laptop', now).granted, true, 'reading does not expire');
  assert.equal(judgeGrant(row('schedule', 'connector', now, null), 'schedule', 'laptop', now).granted, false, 'the other connection');
  assert.equal(judgeGrant(row('schedule', 'laptop', 'ayer', null), 'schedule', 'laptop', now).reason, 'unreadable');
  assert.equal(judgeGrant(row('schedule', 'laptop', now + DAY, null), 'schedule', 'laptop', now).reason, 'unreadable', 'granted in the future');
  assert.equal(judgeGrant(row('pva_write', 'laptop', now, null), 'pva_write', 'laptop', now).reason, 'unreadable', 'a write grant without expiry');
  assert.equal(
    judgeGrant(row('pva_write', 'laptop', now, now + 30 * DAY), 'pva_write', 'laptop', now).reason,
    'unreadable',
    'a write grant longer than 7 days'
  );
  assert.equal(judgeGrant(row('pva_write', 'laptop', now - DAY, now + 6 * DAY), 'pva_write', 'laptop', now).granted, true);
  assert.equal(judgeGrant(row('pva_write', 'laptop', now - 8 * DAY, now - DAY), 'pva_write', 'laptop', now).reason, 'expired');
  const renewed = grantPermission(USER, 'laptop', 'pva_write', { now });
  assert.equal(renewed.areas.find((area) => area.key === 'pva_write').grants.laptop.expiresAt, new Date(now + WRITE_GRANT_TTL_MS).toISOString());
  revokePermission(USER, 'laptop', 'pva_write');
  assert.throws(() => grantPermission(USER, 'telefono', 'schedule'), /Conexión desconocida/);
  assert.throws(() => grantPermission(USER, 'laptop', 'todo'), /Área desconocida/);

  // ── The gate, through the real MCP server ──
  const decisions = [];
  onDecision((decision) => decisions.push(decision));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });

  const allowed = await call('get_overview');
  assert.equal(allowed.isError, undefined, textOf(allowed));
  revokePermission(USER, 'laptop', 'curriculum_enrollment');
  const refused = await call('get_overview');
  assert.equal(refused.isError, true, 'a revoke is refused on the very next call');
  assert.match(textOf(refused), /“Pénsum e inscripción” \(curriculum_enrollment\)/, 'names the area');
  assert.match(textOf(refused), /Solo el estudiante lo da, en Ajustes, Agentes de IA, o con `mikampus permisos dar laptop curriculum_enrollment`/);
  assert.ok((await client.listTools()).tools.some((tool) => tool.name === 'get_overview'), 'a refused tool stays listed');
  assert.equal((await call('get_schedule')).isError, undefined, 'another area keeps working');
  grantPermission(USER, 'laptop', 'curriculum_enrollment');
  assert.equal((await call('get_overview')).isError, undefined, 'granting again works at once');
  assert.ok(decisions.some((decision) => decision.tool === 'get_overview' && decision.allowed === false && decision.area === 'curriculum_enrollment'));
  assert.ok(decisions.some((decision) => decision.tool === 'get_schedule' && decision.allowed === true));
  onDecision(null);

  // Writing: the write tools exist with the write lane, and still refuse.
  const watch = await call('micampus_watch', { enabled: true });
  assert.equal(watch.isError, true);
  assert.match(textOf(watch), /micampus_write/);
  // An expired write grant is a no, and says it expired.
  db.prepare('INSERT INTO agent_grant (user_id, connection, area, granted_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    USER, 'laptop', 'micampus_write', now - 8 * DAY, now - DAY
  );
  assert.match(textOf(await call('micampus_watch', { enabled: true })), /venció/);
  revokePermission(USER, 'laptop', 'micampus_write');

  // The action lane: a PVA ticket needs pva_write even with micampus_write.
  grantPermission(USER, 'laptop', 'micampus_write');
  const pvaProposal = await call('propose_action', {
    payload: { kind: 'pva_forum_reply', postId: 1, forumName: 'Foro de prueba', message: 'Hola' },
  });
  assert.equal(pvaProposal.isError, true);
  assert.match(textOf(pvaProposal), /pva_write/);
  assert.deepEqual(areasForCall('confirm_action', { ticketId: 't1' }, { ticketKind: () => 'pva_submit_for_grading' }), ['pva_write']);
  assert.deepEqual(areasForCall('cancel_action', { ticketId: 't1' }, { ticketKind: () => 'drop_class' }), ['micampus_write']);
  assert.equal(areasForCall('confirm_action', { ticketId: 't1' }, { ticketKind: () => 'inventado' }), null, 'an unknown ticket kind has no area');
  revokePermission(USER, 'laptop', 'micampus_write');

  // sync_now needs every area it refreshes.
  assert.deepEqual(areasForCall('sync_now', { datasets: ['grades'] }).sort(), ['schedule', 'tasks_grades']);
  assert.ok(areasForCall('sync_now', { catalog: [{ term: '1940', courseCode: 'ICC321' }] }).includes('curriculum_enrollment'));
  revokePermission(USER, 'laptop', 'tasks_grades');
  assert.match(textOf(await call('sync_now', { datasets: ['pvaForums'] })), /tasks_grades/);
  grantPermission(USER, 'laptop', 'tasks_grades');

  // Unknown tool, unknown connection: no.
  assert.equal(checkToolCall({ connection: 'laptop', name: 'inventada' }).allowed, false);
  assert.match(checkToolCall({ connection: 'laptop', name: 'inventada' }).message, /no tiene un área de permisos/);
  assert.equal(checkToolCall({ connection: undefined, name: 'get_schedule' }).allowed, false);
  const nobody = await connect({ allowWrites: true });
  assert.equal((await nobody.client.callTool({ name: 'get_schedule', arguments: {} })).isError, true, 'a server without a connection refuses everything');
  await nobody.client.close();
  await nobody.server.close();

  // Each connection has its own grants.
  const connector = await connect({ connection: 'connector', allowWrites: true });
  revokePermission(USER, 'connector', 'schedule');
  assert.equal((await connector.client.callTool({ name: 'get_schedule', arguments: {} })).isError, true);
  assert.equal((await call('get_schedule')).isError, undefined, 'the laptop keeps its grant');
  grantPermission(USER, 'connector', 'schedule');
  await connector.client.close();
  await connector.server.close();
  await client.close();
  await server.close();

  // Unreadable means no: a broken table refuses, never allows.
  {
    const saved = db.prepare('SELECT * FROM agent_grant').all();
    db.exec('ALTER TABLE agent_grant RENAME TO agent_grant_aside');
    const verdict = checkToolCall({ connection: 'laptop', name: 'get_schedule' });
    assert.equal(verdict.allowed, false, 'a table that cannot be read is a no');
    db.exec('ALTER TABLE agent_grant_aside RENAME TO agent_grant');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM agent_grant').get().n, saved.length);
  }

  // ── R3: no MCP tool and no agent token reaches the grants ──
  assert.ok(!Object.hasOwn(READ_ALLOWLIST, 'agent_grant'), 'agent_grant is not in the read allowlist');
  assert.throws(() => readRows('SELECT g.area FROM agent_grant g', [], { g: 'agent_grant' }), /allowlist/);
  assert.throws(() => assertAgentRoute('/api/agentes/permisos/laptop/payments'), /solo el estudiante/);
  assert.doesNotThrow(() => assertAgentRoute('/api/enroll'));
  for (const file of ['actions.js', 'write.js', 'tools.js', 'read.js', 'server.js', 'http.js', 'stdio.js', 'tickets.js']) {
    const source = (await readFile(path.join(root, 'src', 'mcp', file), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
    const hits = source.match(/\/api\/agentes\/permisos/g) ?? [];
    assert.equal(hits.length, 0, `src/mcp/${file} names the permissions route`);
    assert.ok(!/from '\.\.\/permissions\.js'/.test(source), `src/mcp/${file} imports the student's side`);
  }
  // The router sits behind the session and CSRF guard in src/server.js.
  const serverSource = await readFile(path.join(root, 'src', 'server.js'), 'utf8');
  const guardAt = serverSource.indexOf("app.use('/api', auth.localRequestGuard, auth.authMiddleware)");
  const mountAt = serverSource.indexOf("app.use('/api/agentes/permisos', createPermissionsRouter())");
  assert.ok(guardAt !== -1 && mountAt > guardAt, 'the permissions router is mounted after the session guard');

  const auth = await import('../src/auth.js');
  const { writeCredential } = await import('../src/credentialStore.js');
  const { createWriteLaneRouter } = await import('../src/writeLane.js');
  const express = (await import('express')).default;
  writeCredential({ username: '2051-0000', password: 'clave-de-prueba' });
  const app = express();
  app.use('/api/agente', createWriteLaneRouter());
  app.use(express.json());
  app.use('/api', auth.localRequestGuard, auth.authMiddleware);
  app.use('/api/agentes/permisos', createPermissionsRouter());
  httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${httpServer.address().port}`;
  const origin = { origin: base };
  const agentHeader = { 'x-mikampus-agent-token': process.env.MIKAMPUS_AGENT_TOKEN };
  const session = auth.createSession(USER);
  const cookie = { cookie: `${auth.SESSION_COOKIE}=${session.token}` };
  const csrf = { [auth.CSRF_HEADER]: session.csrfToken };

  assert.equal((await fetch(`${base}/api/agentes/permisos`)).status, 401, 'no session, no list');
  assert.equal((await fetch(`${base}/api/agentes/permisos`, { headers: agentHeader })).status, 401, 'the agent token alone gets nothing');
  assert.equal(
    (await fetch(`${base}/api/agentes/permisos/laptop/payments`, { method: 'PUT', headers: { ...agentHeader, ...origin } })).status,
    401,
    'the agent token cannot grant'
  );
  assert.equal(
    (await fetch(`${base}/api/agentes/permisos`, { headers: { ...cookie, ...agentHeader } })).status,
    403,
    'a request with the agent token is refused even with a session'
  );
  assert.equal(
    (await fetch(`${base}/api/agentes/permisos/laptop/payments`, { method: 'PUT', headers: { ...cookie, ...origin } })).status,
    403,
    'no CSRF, no grant'
  );
  const list = await fetch(`${base}/api/agentes/permisos`, { headers: cookie });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).areas.find((area) => area.key === 'payments').grants.laptop.granted, false);
  const put = await fetch(`${base}/api/agentes/permisos/laptop/payments`, { method: 'PUT', headers: { ...cookie, ...csrf, ...origin } });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).areas.find((area) => area.key === 'payments').grants.laptop.granted, true);
  const del = await fetch(`${base}/api/agentes/permisos/laptop/payments`, { method: 'DELETE', headers: { ...cookie, ...csrf, ...origin } });
  assert.equal(del.status, 200);
  assert.equal((await del.json()).areas.find((area) => area.key === 'payments').grants.laptop.granted, false);
  const bad = await fetch(`${base}/api/agentes/permisos/laptop/todo`, { method: 'PUT', headers: { ...cookie, ...csrf, ...origin } });
  assert.equal(bad.status, 400);
  // The write lane (singular) has no permissions route.
  const viaLane = await fetch(`${base}/api/agente/permisos`, { headers: agentHeader });
  assert.equal(viaLane.status, 404, 'the write lane does not serve the grants');

  // ── The CLI ──
  const shown = runPermissionsCommand([], { userId: USER });
  assert.equal(shown.ok, true);
  assert.ok(shown.lines.some((line) => /payments\s+Pagos\. laptop: no; connector: no\./.test(line)));
  assert.ok(shown.lines.some((line) => /Todavía ninguna herramienta/.test(line)));
  const given = runPermissionsCommand(['dar', 'connector', 'pva_write'], { userId: USER, now });
  assert.equal(given.ok, true);
  assert.match(given.lines[0], /Permiso dado: Escribir en la PVA \(pva_write\) para connector, vence/);
  assert.match(runPermissionsCommand(['grant', 'laptop', 'schedule'], { userId: USER }).lines[0], /no vence/);
  const taken = runPermissionsCommand(['quitar', 'connector', 'pva_write'], { userId: USER });
  assert.match(taken.lines[0], /Permiso quitado/);
  assert.equal(runPermissionsCommand(['dar', 'connector'], { userId: USER }).ok, false, 'usage without an area');
  assert.equal(runPermissionsCommand(['dar', 'telefono', 'schedule'], { userId: USER }).ok, false);
  const { CLI_COMMANDS } = await import('../src/cliCommands.js');
  assert.ok(CLI_COMMANDS.includes('permisos'));

  // ── A new account starts with no grant ──
  clearPersonalData(USER);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM agent_grant WHERE user_id = ?').get(USER).n, 0);
  assert.equal(checkToolCall({ connection: 'laptop', name: 'get_schedule' }).allowed, false);

  console.log('✓ permisos de agentes: un área por herramienta, lectura conservada y escritura apagada, falla cerrado, revocar es inmediato, solo el estudiante los cambia');
} finally {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  db.close();
  await rm(dir, { recursive: true, force: true });
}

// El MCP por HTTP (src/mcp/http.js): que sin el token no conteste nada, que solo
// acepte POST /mcp con un cuerpo acotado, que nunca liste el carril de acción, y
// que una llamada real devuelva el mismo sobre que por stdio.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-mcp-http-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;

const { db } = await import('../src/db.js');
db.exec("INSERT OR IGNORE INTO users (id, portal_username) VALUES (1, 'estudiante.prueba')");
db.exec("INSERT INTO profile (user_id, career, pensum_no, cohort_start_term) VALUES (1, 'ICC', '2020', 'Septiembre de 2051')");

const { createHandler, start, tokenMatches, MAX_BODY } = await import('../src/mcp/http.js');
const { READ_TOOLS } = await import('../src/mcp/tools.js');

const TOKEN = 'a'.repeat(40);
const ACCEPT = 'application/json, text/event-stream';

let server;
try {
  // ── Cierres de configuración ────────────────────────────────────────────
  await assert.rejects(createHandler({ token: 'corto' }), /MIKAMPUS_MCP_TOKEN/, 'un token corto no arranca');
  await assert.rejects(createHandler({}), /MIKAMPUS_MCP_TOKEN/, 'sin token no arranca');
  await assert.rejects(
    start({ env: { MIKAMPUS_MCP_TOKEN: TOKEN }, argv: ['node', 'http.js', '--allow-actions'] }),
    /solo lectura/,
    '--allow-actions no se sirve por HTTP'
  );
  await assert.rejects(
    start({ env: { MIKAMPUS_MCP_TOKEN: TOKEN, MIKAMPUS_MCP_ACTIONS: 'on' }, argv: ['node', 'http.js'] }),
    /solo lectura/,
    'MIKAMPUS_MCP_ACTIONS=on tampoco'
  );

  assert.equal(tokenMatches(TOKEN, `Bearer ${TOKEN}`), true);
  assert.equal(tokenMatches(TOKEN, `Bearer ${TOKEN}x`), false);
  assert.equal(tokenMatches(TOKEN, TOKEN), false, 'sin el esquema Bearer no pasa');
  assert.equal(tokenMatches(TOKEN, undefined), false);

  // actions.js no se alcanza desde http.js por ningún import, ni dinámico.
  const source = await readFile(path.join(root, 'src', 'mcp', 'http.js'), 'utf8');
  assert.ok(!/actions\.js/.test(source.replace(/^\s*\/\/.*$/gm, '')), 'http.js no importa actions.js');
  assert.ok(!/registerActions/.test(source), 'http.js no registra el carril de acción');
  assert.ok(!/dotenv/.test(source), 'http.js no carga el .env: la contraseña del portal no entra a este proceso');

  // ── Peticiones ──────────────────────────────────────────────────────────
  const handle = await createHandler({ token: TOKEN, now: () => new Date('2026-09-01T10:00:00') });
  server = http.createServer((req, res) => void handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const rpc = (body, headers = {}) =>
    fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', accept: ACCEPT, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: '' })).status, 401, 'sin token, 401');
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: 'Bearer otro' })).status, 401, 'token ajeno, 401');
  assert.equal((await fetch(`${base}/otra`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 404);
  assert.equal((await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 405, 'GET no se sirve');
  assert.equal((await rpc('{no es json')).status, 400);
  assert.equal((await rpc('x'.repeat(MAX_BODY + 1))).status, 413, 'el cuerpo está acotado');

  const init = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } },
  });
  assert.equal(init.status, 200);
  const initBody = await init.json();
  assert.equal(initBody.result.serverInfo.name, 'mikampus');
  assert.match(initBody.result.instructions, /solo lectura/, 'las instrucciones dicen solo lectura');
  assert.equal(init.headers.get('mcp-session-id'), null, 'sin estado: no hay sesión');

  const list = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  const names = list.result.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, READ_TOOLS.map((tool) => tool.name).sort(), 'lista exactamente las de lectura');
  assert.ok(!names.includes('propose_action') && !names.includes('confirm_action'), 'nada del carril de acción');
  assert.ok(list.result.tools.every((tool) => tool.annotations?.readOnlyHint === true));

  const call = await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_overview', arguments: {} } })).json();
  assert.equal(call.result.isError, undefined, call.result.content?.[0]?.text);
  assert.equal(call.result.structuredContent.data.profile.career, 'ICC', 'el sobre llega igual que por stdio');
  assert.ok(!JSON.stringify(call.result).includes('estudiante.prueba'), 'la identidad no sale por HTTP');

  console.log('mcp-http: ok');
} finally {
  server?.close();
  await rm(dir, { recursive: true, force: true });
}

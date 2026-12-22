// El carril de escritura del MCP (src/writeLane.js y src/mcp/write.js).
//
// Sin red ni portal: PeopleSoft no se toca, y la PVA es un sitio de mentira
// que guarda cada llamada. Lo que se verifica es que ninguna escritura salga
// sin el preview y su confirmToken, que el token sea de un solo uso y esté
// atado al contenido, que el carril no acepte declaraciones ni términos, que
// el recibo quede en el action_log con la respuesta literal, y que un cliente
// con el token de lectura siga sin ver nada de esto.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-mcp-write-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.MIKAMPUS_AGENT_TOKEN = 'agente-'.repeat(6);
process.env.MIKAMPUS_UPLOAD_ROOT = path.join(dir, 'entregas');
process.env.MIKAMPUS_SILENT = '1';
fs.mkdirSync(process.env.MIKAMPUS_RUNTIME_DIR, { recursive: true });
fs.mkdirSync(process.env.MIKAMPUS_UPLOAD_ROOT, { recursive: true });

const { db } = await import('../src/db.js');
const { writeCredential, writePvaPassword, writePvaToken } = await import('../src/credentialStore.js');
const { saveCourses } = await import('../src/moodle/courses.js');
const { saveAssignments } = await import('../src/moodle/assignments.js');
const { consentReason } = await import('../src/peoplesoft/consentGate.js');
const lane = await import('../src/writeLane.js');
const express = (await import('express')).default;
const { createHandler } = await import('../src/mcp/http.js');
const { READ_TOOLS } = await import('../src/mcp/tools.js');
const { WRITE_TOOL_NAMES } = await import('../src/mcp/write.js');

const fixture = async (name) => JSON.parse(await readFile(path.join(root, 'fixtures', name), 'utf8'));
const htmlText = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');

const USER = 1;
const NOW = Date.now();
const S = Math.floor(NOW / 1000);
const DRAFTS = 900001;
const STATEMENT = 900006;

// La PVA de mentira. Contesta según la función y deja registro de todo.
const pvaCalls = [];
let submissionStatus = 'draft';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, options);
  const params = options?.body instanceof URLSearchParams ? options.body : new URLSearchParams();
  const wsfunction = params.get('wsfunction') ?? (String(url).includes('upload.php') ? 'upload.php' : 'token.php');
  pvaCalls.push({ wsfunction, params });
  const data = {
    'core_files_get_unused_draft_itemid': { itemid: 777 },
    'upload.php': [{ itemid: 777, filename: 'x' }],
    'mod_assign_save_submission': [],
    'mod_assign_get_submission_status': {
      lastattempt: {
        submission: { id: 1, attemptnumber: 0, timecreated: S, timemodified: S, status: submissionStatus, groupid: 0, latest: 1, plugins: [] },
        submissionsenabled: true,
        locked: false,
        graded: false,
        canedit: true,
        caneditowner: true,
        cansubmit: true,
        gradingstatus: 'notgraded',
      },
      warnings: [],
    },
  }[wsfunction] ?? [];
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
};

const config = (assignmentId, rows) => {
  db.prepare('DELETE FROM pva_assignment_config WHERE assignment_id = ?').run(assignmentId);
  for (const [subtype, plugin, name, value] of rows) {
    db.prepare('INSERT INTO pva_assignment_config (assignment_id, subtype, plugin, name, value) VALUES (?, ?, ?, ?, ?)').run(assignmentId, subtype, plugin, name, value);
  }
};
const lastActions = (n = 5) => db.prepare('SELECT action, detail, portal_response AS response, ok FROM action_log ORDER BY id DESC LIMIT ?').all(n);
const CTX = { userId: USER };

let laneServer;
let mcpServer;
try {
  db.exec("INSERT OR IGNORE INTO users (id, portal_username) VALUES (1, 'estudiante.prueba')");
  writeCredential({ username: '2021-0000', password: 'clave-portal' });
  writePvaPassword('clave-pva');
  writePvaToken('token-de-prueba');
  saveCourses(USER, await fixture('pva-courses.json'), { now: NOW });
  saveAssignments(USER, await fixture('pva-assignments.json'), { now: NOW });
  for (const id of [DRAFTS, STATEMENT]) {
    db.prepare('UPDATE pva_assignment SET duedate = ?, cutoffdate = NULL, allowsubmissionsfromdate = NULL, nosubmissions = 0 WHERE assignment_id = ?').run(S + 86_400, id);
    config(id, [
      ['assignsubmission', 'onlinetext', 'enabled', '1'],
      ['assignsubmission', 'file', 'enabled', '1'],
      ['assignsubmission', 'file', 'maxfilesubmissions', '3'],
      ['assignsubmission', 'file', 'maxsubmissionsizebytes', '100000'],
    ]);
  }
  db.prepare('UPDATE pva_assignment SET submissiondrafts = 1, requiresubmissionstatement = 0 WHERE assignment_id = ?').run(DRAFTS);
  db.prepare('UPDATE pva_assignment SET submissiondrafts = 0, requiresubmissionstatement = 1 WHERE assignment_id = ?').run(STATEMENT);

  // ── La parada ante términos no frena las confirmaciones conocidas ──
  {
    for (const name of ['recon-cart-phase85-step2.html', 'recon-drop-paso2-confirmacion.html']) {
      const html = await readFile(path.join(root, 'fixtures', name), 'utf8');
      const checkboxes = (html.match(/type="?checkbox/gi) ?? []).length;
      assert.equal(consentReason({ text: htmlText(html), checkboxes }), null, `${name}: la confirmación real no dispara la parada`);
    }
    assert.match(consentReason({ text: 'Acepto los términos y condiciones de la matrícula' }), /no acepta por nadie/);
    assert.match(consentReason({ text: 'Proceed to payment' }), /no acepta por nadie/);
    assert.match(consentReason({ text: 'Confirm classes', checkboxes: 1 }), /casilla/);
    assert.equal(consentReason({ text: 'Term Information Add Classes 2. Confirm classes' }), null, '"Term" no es "términos"');
  }

  // ── El token: un solo uso, con vencimiento y atado al contenido ──
  {
    assert.equal(lane.stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] }), lane.stableStringify({ a: [2, { c: 2, d: 1 }], b: 1 }));
    const t = lane.issueToken('k', 'digest-1');
    assert.throws(() => lane.consumeToken(t.confirmToken, 'k', 'digest-2'), /contenido cambió/);
    assert.throws(() => lane.consumeToken(t.confirmToken, 'k', 'digest-1'), /ya usado/, 'un token presentado con otro contenido queda quemado');
    const u = lane.issueToken('k', 'd');
    assert.throws(() => lane.consumeToken(u.confirmToken, 'otra', 'd'), /otra acción/);
    const v = lane.issueToken('k', 'd', { now: NOW - lane.TOKEN_TTL_MS - 1 });
    assert.throws(() => lane.consumeToken(v.confirmToken, 'k', 'd'), /venció/);
    const w = lane.issueToken('k', 'd');
    lane.consumeToken(w.confirmToken, 'k', 'd');
    assert.throws(() => lane.consumeToken(w.confirmToken, 'k', 'd'), /ya usado/, 'un solo uso');
  }

  // ── Archivos: texto, base64 o ruta, sin salir de la carpeta de entregas ──
  {
    fs.writeFileSync(path.join(process.env.MIKAMPUS_UPLOAD_ROOT, 'informe.pdf'), 'PDF falso');
    fs.writeFileSync(path.join(dir, 'secreto.txt'), 'no');
    fs.symlinkSync(path.join(dir, 'secreto.txt'), path.join(process.env.MIKAMPUS_UPLOAD_ROOT, 'enlace.txt'));
    const [a, b, c] = lane.resolveFiles([
      { name: 'main.py', text: 'print(1)\n' },
      { name: 'img.png', base64: Buffer.from('png').toString('base64') },
      { name: 'informe.pdf', path: 'informe.pdf' },
    ]);
    assert.equal(a.size, 9);
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
    assert.equal(b.bytes.toString(), 'png');
    assert.equal(c.source, 'ruta:informe.pdf');
    assert.throws(() => lane.resolveFiles([{ name: 'x.txt', path: '../secreto.txt' }]), /fuera de la carpeta/);
    assert.throws(() => lane.resolveFiles([{ name: 'x.txt', path: 'enlace.txt' }]), /fuera de la carpeta/, 'un enlace simbólico tampoco escapa');
    assert.throws(() => lane.resolveFiles([{ name: '../x.txt', text: 'a' }]), /inválido/);
  }

  // ── Guardar como borrador: preview sin red, ejecución con token, verificación ──
  {
    pvaCalls.length = 0;
    const args = { assignmentId: DRAFTS, text: 'Mi respuesta', files: [{ name: 'main.py', text: 'print(1)\n' }] };
    const preview = await lane.prepareAction(CTX, 'pva_save_submission', args);
    assert.equal(pvaCalls.length, 0, 'el preview no toca la PVA');
    assert.equal(preview.ready, true, JSON.stringify(preview.blockers));
    assert.equal(preview.preview.modo, 'borrador');
    assert.equal(preview.reversible, true);
    assert.equal(preview.preview.archivos[0].name, 'main.py');
    assert.match(preview.preview.archivos[0].sha256, /^[0-9a-f]{64}$/);
    assert.match(preview.confirmToken, /^ct_/);

    await assert.rejects(lane.executeAction(CTX, 'pva_save_submission', args, null), /Falta el confirmToken/);
    await assert.rejects(
      lane.executeAction(CTX, 'pva_save_submission', { ...args, files: [{ name: 'main.py', text: 'print(2)\n' }] }, preview.confirmToken),
      /contenido cambió/,
      'otro archivo con el mismo nombre no pasa'
    );
    assert.equal(pvaCalls.length, 0, 'y no salió nada');

    const again = await lane.prepareAction(CTX, 'pva_save_submission', args);
    // What the record cannot hold does not go out, and its token is spent.
    db.exec("CREATE TRIGGER sin_registro BEFORE INSERT ON agent_log BEGIN SELECT RAISE(ABORT, 'sin registro'); END");
    const unrecorded = await lane.prepareAction(CTX, 'pva_save_submission', args);
    const sent = pvaCalls.filter((entry) => entry.wsfunction === 'mod_assign_save_submission').length;
    await assert.rejects(lane.executeAction(CTX, 'pva_save_submission', args, unrecorded.confirmToken), /No pude anotar esta acción/);
    assert.equal(pvaCalls.filter((entry) => entry.wsfunction === 'mod_assign_save_submission').length, sent, 'sin registro no sale nada');
    db.exec('DROP TRIGGER sin_registro');

    const result = await lane.executeAction(CTX, 'pva_save_submission', args, again.confirmToken);
    assert.equal(result.executed, true);
    assert.equal(result.verified, true, result.verification);
    assert.ok(pvaCalls.some((call) => call.wsfunction === 'mod_assign_save_submission'));
    assert.ok(pvaCalls.some((call) => call.wsfunction === 'mod_assign_get_submission_status'), 'se releyó la PVA');
    const [verification, execution] = lastActions(2);
    assert.equal(execution.action, 'mcp:pva_save_submission');
    assert.match(execution.response, /ok: sin warnings/, 'la respuesta literal queda en el recibo');
    assert.equal(verification.action, 'mcp:pva_save_submission:verificación');
    await assert.rejects(lane.executeAction(CTX, 'pva_save_submission', args, again.confirmToken), /ya usado/, 'el token no se reusa');
  }

  // ── Una verificación que no cuadra se reporta, no se esconde ──
  {
    submissionStatus = 'new';
    const args = { assignmentId: DRAFTS, text: 'Otra' };
    const p = await lane.prepareAction(CTX, 'pva_save_submission', args);
    const r = await lane.executeAction(CTX, 'pva_save_submission', args, p.confirmToken);
    assert.equal(r.verified, false, 'la PVA no muestra el borrador: verified es false');
    submissionStatus = 'draft';
  }

  // ── La declaración de autoría detiene la herramienta ──
  {
    const save = await lane.prepareAction(CTX, 'pva_save_submission', { assignmentId: STATEMENT, text: 'x' });
    assert.equal(save.ready, false);
    assert.equal(save.confirmToken, null, 'sin token no hay forma de ejecutar');
    assert.ok(save.blockers.some((blocker) => /declaración de autoría/.test(blocker)));
    assert.match(save.preview.modo, /FINAL/);
    assert.equal(save.reversible, false);
    const submit = await lane.prepareAction(CTX, 'pva_submit_for_grading', { assignmentId: STATEMENT });
    assert.equal(submit.ready, false);
    assert.ok(submit.blockers.some((blocker) => /declaración/.test(blocker)));
  }

  // ── Una acción local de punta a punta, y argumentos inválidos ──
  {
    const p = await lane.prepareAction(CTX, 'pva_alerts', { enabled: true });
    assert.equal(p.preview.despues.enabled, true);
    const r = await lane.executeAction(CTX, 'pva_alerts', { enabled: true }, p.confirmToken);
    assert.equal(r.verified, true);
    assert.equal(r.state.enabled, true);
    await assert.rejects(lane.prepareAction(CTX, 'pva_alerts', { kinds: { inventado: true } }), /Argumentos inválidos/);
    await assert.rejects(lane.prepareAction(CTX, 'pagar_matricula', {}), /Acción desconocida/);
    await assert.rejects(lane.prepareAction(CTX, 'pva_mark_notifications_read', { notificationIds: [1], allUnread: true }), /uno de los dos/);
  }

  // ── El router del agente: loopback, sin Origin, con el token del agente ──
  const app = express();
  app.use('/api/agente', lane.createWriteLaneRouter());
  laneServer = http.createServer(app);
  await new Promise((resolve) => laneServer.listen(0, '127.0.0.1', resolve));
  const lanePort = laneServer.address().port;
  const laneUrl = `http://127.0.0.1:${lanePort}/api/agente/acciones`;
  const agentHeader = { 'x-mikampus-agent-token': process.env.MIKAMPUS_AGENT_TOKEN };
  assert.equal((await fetch(laneUrl)).status, 401, 'sin token del agente, 401');
  assert.equal((await fetch(laneUrl, { headers: { ...agentHeader, origin: 'http://evil.example' } })).status, 403, 'un navegador no entra');
  // fetch no deja cambiar Host: el caso del proxy se prueba con http.request.
  const foreignHost = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: lanePort, path: '/api/agente/acciones', headers: { ...agentHeader, host: 'mikampus.tailnet.ts.net' } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(foreignHost, 421, 'solo loopback');
  const listed = await (await fetch(laneUrl, { headers: agentHeader })).json();
  assert.ok(listed.actions.some((action) => action.kind === 'micampus_enroll'));
  assert.ok(!listed.actions.some((action) => /pag|pay|term|firm/.test(action.kind)), 'nada que pague, acepte o firme');

  // ── El MCP por HTTP: el token decide el carril ──
  fs.writeFileSync(path.join(process.env.MIKAMPUS_RUNTIME_DIR, 'agent.lock.json'), JSON.stringify({ pid: process.pid, port: lanePort }));
  const READ = 'r'.repeat(40);
  const WRITE = 'w'.repeat(40);
  await assert.rejects(createHandler({ token: READ, writeToken: READ }), /distinto/, 'el de escritura no puede ser el de lectura');
  await assert.rejects(createHandler({ token: READ, writeToken: 'corto' }), /WRITE_TOKEN/);
  const handle = await createHandler({ token: READ, writeToken: WRITE });
  mcpServer = http.createServer((req, res) => void handle(req, res));
  await new Promise((resolve) => mcpServer.listen(0, '127.0.0.1', resolve));
  const mcpBase = `http://127.0.0.1:${mcpServer.address().port}/mcp`;
  const rpc = async (token, body) =>
    (
      await fetch(mcpBase, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify(body),
      })
    ).json();
  const toolsOf = async (token) => (await rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools;

  const readTools = await toolsOf(READ);
  assert.deepEqual(readTools.map((tool) => tool.name).sort(), READ_TOOLS.map((tool) => tool.name).sort(), 'el token de lectura ve solo lectura');
  const writeTools = await toolsOf(WRITE);
  for (const name of WRITE_TOOL_NAMES) assert.ok(writeTools.some((tool) => tool.name === name), `el de escritura ve ${name}`);
  for (const tool of writeTools.filter((entry) => WRITE_TOOL_NAMES.includes(entry.name) && !['sync_now', 'get_pva_discussions'].includes(entry.name))) {
    assert.match(tool.description, /sí explícito/, `${tool.name} dice que exige el sí de Elias`);
    assert.match(tool.description, /deshace|deshacer/, `${tool.name} dice si se deshace`);
    assert.ok(tool.inputSchema.properties.dryRun && tool.inputSchema.properties.confirmToken, `${tool.name} es de dos pasos`);
  }

  const call = (token, name, args) => rpc(token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
  const denied = await call(READ, 'pva_alerts', { enabled: false });
  assert.ok(denied.error || denied.result?.isError, 'con el token de lectura la herramienta de escritura no existe');

  // The write token alone is not enough: writing areas start off, and the tool
  // stays listed but refuses until the student grants its area.
  assert.ok(writeTools.some((tool) => tool.name === 'pva_alerts'), 'a refused tool stays listed');
  const ungranted = await call(WRITE, 'pva_alerts', { enabled: false });
  assert.equal(ungranted.result.isError, true, 'without the grant, no preview');
  assert.match(ungranted.result.content[0].text, /calendar_reminders.*Ajustes, Agentes de IA.*mikampus permisos/);
  const { grantPermission, revokePermission } = await import('../src/permissions.js');
  grantPermission(USER, 'connector', 'calendar_reminders');

  const preview = await call(WRITE, 'pva_alerts', { enabled: false });
  assert.equal(preview.result.isError, undefined, preview.result.content?.[0]?.text);
  const token = preview.result.structuredContent.confirmToken;
  assert.match(token, /^ct_/, 'el confirmToken sobrevive al sanitize');
  assert.match(preview.result.content[0].text, /PREVIEW, no se ejecutó nada/);
  const noToken = await call(WRITE, 'pva_alerts', { enabled: false, dryRun: false });
  assert.equal(noToken.result.isError, true);
  const done = await call(WRITE, 'pva_alerts', { enabled: false, dryRun: false, confirmToken: token });
  assert.equal(done.result.isError, undefined, done.result.content?.[0]?.text);
  assert.match(done.result.content[0].text, /VERIFICADO/);
  const reused = await call(WRITE, 'pva_alerts', { enabled: false, dryRun: false, confirmToken: token });
  assert.equal(reused.result.isError, true, 'el mismo token no ejecuta dos veces');

  // A revoke between the preview and the execution wins: the check runs on
  // every call, not when the session opens.
  {
    const again = await call(WRITE, 'pva_alerts', { enabled: true });
    const pending = again.result.structuredContent.confirmToken;
    revokePermission(USER, 'connector', 'calendar_reminders');
    const afterRevoke = await call(WRITE, 'pva_alerts', { enabled: true, dryRun: false, confirmToken: pending });
    assert.equal(afterRevoke.result.isError, true, 'a revoke is immediate');
    assert.match(afterRevoke.result.content[0].text, /no tiene permiso/);
  }

  // No agent enrolls by itself: neither the MCP nor the lane offers it.
  {
    assert.ok(!writeTools.some((tool) => tool.name === 'micampus_schedule_enroll'), 'no scheduled enrollment in the MCP');
    const watch = writeTools.find((tool) => tool.name === 'micampus_watch');
    assert.ok(watch, 'the seat watch that only notifies stays');
    assert.deepEqual(Object.keys(watch.inputSchema.properties).sort(), ['confirmToken', 'dryRun', 'enabled', 'scope']);
    grantPermission(USER, 'connector', 'micampus_write');
    const direct = (kind, args) =>
      fetch(`http://127.0.0.1:${lanePort}/api/agente/prepare`, {
        method: 'POST',
        headers: { ...agentHeader, 'content-type': 'application/json', 'x-mikampus-connection': 'connector' },
        body: JSON.stringify({ kind, args }),
      });
    for (const [kind, args] of [
      ['micampus_schedule_enroll', { atISO: '2027-01-08T08:30:00-04:00' }],
      ['micampus_schedule_enroll', { atISO: null }],
      ['micampus_watch', { enabled: true, autoEnroll: true }],
      ['micampus_watch', { enabled: true, autoEnroll: false }],
      ['micampus_watch', { enabled: true, appointmentAt: '2027-01-08T08:30:00-04:00' }],
    ]) {
      const response = await direct(kind, args);
      assert.equal(response.status, 403, `${kind} ${JSON.stringify(args)} is refused even when called directly`);
      assert.match((await response.json()).error, /no inscribe por su cuenta/);
    }
    const notifyOnly = await direct('micampus_watch', { enabled: true });
    assert.equal(notifyOnly.status, 200, 'the watch that only notifies prepares');
    assert.match((await notifyOnly.json()).preview.efecto, /No inscribe nada/);
  }

  // ── sync_now: fuerza las fuentes pedidas con la sesión del agente y dice qué pasó ──
  {
    const { SOURCES, setSourceRunner } = await import('../src/syncOrchestrator.js');
    const ran = [];
    for (const source of SOURCES) setSourceRunner(source.key, async () => (ran.push(source.key), { detail: `stub ${source.key}` }));
    const synced = await call(WRITE, 'sync_now', { datasets: ['pvaForums'] });
    assert.equal(synced.result.isError, undefined, synced.result.content?.[0]?.text);
    const forums = synced.result.structuredContent.sources.find((entry) => entry.key === 'pvaForums');
    assert.ok(forums, 'sync_now devuelve la fuente pedida');
    assert.equal(forums.status, 'updated', JSON.stringify(synced.result.structuredContent));
    assert.ok(ran.includes('pvaForums'), 'corrió el runner de la fuente pedida');
    assert.match(synced.result.content[0].text, /actualizadas.*pvaForums: updated/);
    const bad = await call(WRITE, 'sync_now', { datasets: ['inventada'] });
    assert.equal(bad.result.isError, true);
    // The gate refuses a source with no area before the lane sees it.
    assert.match(bad.result.content[0].text, /La fuente inventada no existe o no tiene un área de permisos/);
    const readSync = await call(READ, 'sync_now', { datasets: ['pvaForums'] });
    assert.ok(readSync.error || readSync.result?.isError, 'sync_now no existe con el token de lectura');
  }

  const everything = JSON.stringify(lastActions(50));
  for (const secret of ['clave-portal', 'clave-pva', 'token-de-prueba', process.env.MIKAMPUS_AGENT_TOKEN]) {
    assert.ok(!everything.includes(secret), 'el recibo no guarda contraseñas ni tokens');
  }

  // ── Ninguna escritura automática, verificado sobre los imports ──
  {
    const STATIC_IMPORT = /^\s*import\s+(?:[^'"]*from\s+)?['"]([^'"]+)['"]/gm;
    const graph = async (entry) => {
      const seen = new Set();
      const pending = [entry];
      while (pending.length) {
        const file = pending.pop();
        if (seen.has(file)) continue;
        seen.add(file);
        let source;
        try {
          source = await readFile(file, 'utf8');
        } catch {
          continue;
        }
        for (const match of source.matchAll(STATIC_IMPORT)) if (match[1].startsWith('.')) pending.push(path.resolve(path.dirname(file), match[1]));
      }
      return [...seen].map((file) => path.relative(root, file));
    };
    for (const entry of ['src/syncOrchestrator.js', 'src/scheduler.js', 'src/cron.js']) {
      const reach = await graph(path.join(root, entry));
      for (const writer of ['src/writeLane.js', 'src/moodle/messages.js']) assert.ok(!reach.includes(writer), `${entry} no alcanza ${writer}`);
    }
    const mcpReach = await graph(path.join(root, 'src/mcp/write.js'));
    assert.ok(!mcpReach.includes('src/db.js'), 'write.js no abre la base con permiso de escritura');
  }
} finally {
  globalThis.fetch = realFetch;
  laneServer?.close();
  mcpServer?.close();
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ escritura por MCP: preview sin red, token de un solo uso atado al contenido, verificación releyendo, sin declaraciones ni términos, y el token de lectura sigue siendo de lectura');

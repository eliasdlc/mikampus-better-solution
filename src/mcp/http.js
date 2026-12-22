#!/usr/bin/env node
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { configureRuntimePaths } from '../paths.js';

// El servidor MCP sobre HTTP, para un cliente remoto (Claude Duet) que llega por
// un gateway con OAuth y un túnel sin hostname público (deploy/duet/README.md).
//
// Es un proceso propio y no una ruta del Express del agente, por la misma razón
// que stdio.js: los datos contestan aunque el agente esté apagado.
//
// Dos carriles, elegidos por el token con que llega cada petición:
//
//   MIKAMPUS_MCP_TOKEN        solo lectura. Es el de siempre y sigue igual.
//   MIKAMPUS_MCP_WRITE_TOKEN  lectura más las herramientas de escritura de
//                             src/mcp/write.js. Opcional: sin él, este proceso
//                             es de solo lectura como antes.
//
// La escritura no la hace este proceso: write.js le pide al agente, que es el
// dueño de la sesión del portal (src/writeLane.js), y cada escritura exige un
// preview y un confirmToken atado a ese contenido. La conexión a la base de
// este proceso sigue siendo readOnly + query_only en los dos carriles.
//
// El carril de acción viejo (propose/confirm con código por push) sigue sin
// servirse por HTTP: con --allow-actions el proceso no arranca, y actions.js
// no se importa en ningún camino de este archivo.
//
// A diferencia de stdio.js, no carga el .env: ahí viven la contraseña del portal
// y la llave del vault, y ningún carril de este proceso las necesita. Un proceso
// que atiende peticiones de afuera no debería tenerlas en su entorno.
//
// Tres cierres antes de que una petición toque una herramienta:
//   1. escucha solo en loopback (127.0.0.1 por defecto);
//   2. exige un bearer token (32 caracteres o más), comparado en tiempo
//      constante, y el de escritura tiene que ser distinto del de lectura;
//   3. solo POST /mcp, con el cuerpo limitado a 1 MiB en lectura y a 48 MiB
//      en escritura, donde viajan archivos en base64.
// Sin estado: cada petición arma su servidor y su transporte, así no hay sesión
// que se quede colgada si el gateway se reinicia.

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8793;
export const MAX_BODY = 1 << 20;
export const MAX_WRITE_BODY = 48 << 20;
export const MIN_TOKEN_LENGTH = 32;

function digest(value) {
  return createHash('sha256').update(value).digest();
}

export function tokenMatches(expected, header) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  // Comparar los hash y no las cadenas: timingSafeEqual exige el mismo largo, y
  // el largo del token no debería filtrarse por el tiempo de respuesta.
  return timingSafeEqual(digest(expected), digest(header.slice('Bearer '.length)));
}

function plain(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function createHandler({ token, writeToken = null, now } = {}) {
  if (typeof token !== 'string' || token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`MIKAMPUS_MCP_TOKEN falta o tiene menos de ${MIN_TOKEN_LENGTH} caracteres`);
  }
  if (writeToken != null) {
    if (typeof writeToken !== 'string' || writeToken.length < MIN_TOKEN_LENGTH) {
      throw new Error(`MIKAMPUS_MCP_WRITE_TOKEN tiene menos de ${MIN_TOKEN_LENGTH} caracteres`);
    }
    // Si fueran iguales, todo cliente de lectura sería de escritura.
    if (writeToken === token) throw new Error('MIKAMPUS_MCP_WRITE_TOKEN tiene que ser distinto de MIKAMPUS_MCP_TOKEN');
  }
  const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const { createMcpServer, registerWrites } = await import('./server.js');

  return async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/mcp') return plain(res, 404, 'not found');
    // Se comparan los dos siempre, para que el tiempo no diga cuál coincidió.
    const isRead = tokenMatches(token, req.headers.authorization);
    const isWrite = writeToken != null && tokenMatches(writeToken, req.headers.authorization);
    if (!isRead && !isWrite) return plain(res, 401, 'unauthorized');
    if (req.method !== 'POST') return plain(res, 405, 'only POST', { allow: 'POST' });
    const limit = isWrite ? MAX_WRITE_BODY : MAX_BODY;
    if (Number(req.headers['content-length'] ?? '0') > limit) return plain(res, 413, 'body too large');

    let parsed;
    try {
      const body = await readBody(req, limit);
      parsed = JSON.parse(body.toString('utf8'));
    } catch (error) {
      return plain(res, error.status ?? 400, error.status ? error.message : 'invalid JSON');
    }

    // Both tokens are the connector: its grants are the 'connector' ones. The
    // write token still decides whether the write tools exist at all.
    const server = createMcpServer({ connection: 'connector', allowWrites: isWrite, ...(now ? { now } : {}) });
    if (isWrite) await registerWrites(server);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (error) {
      process.stderr.write(`mikampus-mcp-http: ${error instanceof Error ? error.message : String(error)}\n`);
      if (!res.headersSent) plain(res, 500, 'internal error');
    }
  };
}

export async function start({ env = process.env, argv = process.argv } = {}) {
  if (argv.includes('--allow-actions') || env.MIKAMPUS_MCP_ACTIONS === 'on') {
    throw new Error('mikampus-mcp-http es solo lectura en el carril de acción: propose/confirm no se sirve por HTTP (la escritura va con MIKAMPUS_MCP_WRITE_TOKEN)');
  }
  configureRuntimePaths();
  const handle = await createHandler({ token: env.MIKAMPUS_MCP_TOKEN, writeToken: env.MIKAMPUS_MCP_WRITE_TOKEN || null });
  const host = env.MIKAMPUS_MCP_HOST || DEFAULT_HOST;
  const port = Number(env.MIKAMPUS_MCP_PORT || DEFAULT_PORT);
  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) plain(res, 500, 'internal error');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  // stdout no es protocolo acá, pero la vida del proceso va a stderr igual que
  // en stdio.js, para que el journal la lea en el mismo lugar.
  process.stderr.write(
    `mikampus-mcp-http listo en http://${host}:${port}/mcp (${env.MIKAMPUS_MCP_WRITE_TOKEN ? 'lectura, y escritura con su token' : 'solo lectura'})\n`
  );
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  start().catch((error) => {
    process.stderr.write(`mikampus-mcp-http: ${error.message}\n`);
    process.exit(1);
  });
}

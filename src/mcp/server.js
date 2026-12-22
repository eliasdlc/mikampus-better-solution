import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { assertSchemaReadable } from './db.js';
import { checkToolCall, recordUnreachedCall, scopeFor } from './permissions.js';
import { sanitize } from './redact.js';
import { ABOUT_RESOURCE, READ_TOOLS } from './tools.js';

// El armado del servidor MCP, agnóstico del transporte.
//
// Se sirve por stdio (src/mcp/stdio.js) y por HTTP (src/mcp/http.js), los dos
// como procesos propios y no como rutas del agente: la lectura contesta aunque
// el agente esté apagado. La escritura sí necesita al agente, y se lo pide.

export const SERVER_NAME = 'mikampus';
export const SERVER_VERSION = '0.1.0';

function toolResult({ summary, payload }) {
  // La sanitización corre acá, en el único punto por donde salen todas las
  // respuestas: una clave sensible que se cuele en un objeto armado a mano no
  // tiene otra salida por donde escaparse.
  return {
    content: [{ type: 'text', text: summary }],
    structuredContent: sanitize(payload),
  };
}

function errorResult(error) {
  return {
    content: [{ type: 'text', text: sanitize(error instanceof Error ? error.message : String(error)) }],
    isError: true,
  };
}

// Which connection each server serves ('laptop' for stdio, 'connector' for
// HTTP). Kept beside the server, so registerWrites and registerActions use the
// same one createMcpServer was given and nobody passes it twice.
const CONNECTION_OF = new WeakMap();
// The tools each server registered, with the arguments each one takes.
const SCHEMAS_OF = new WeakMap();

// Every handler of every lane goes through here (src/mcp/permissions.js): the
// student's grant is checked on each call, before the tool runs. A refused
// tool stays listed; its call returns the refusal as a tool error.
function gated(server, tool, handler, lookups) {
  const { name } = tool;
  SCHEMAS_OF.get(server).set(name, z.object(tool.config.inputSchema ?? {}));
  return async (args) => {
    const connection = CONNECTION_OF.get(server);
    const verdict = checkToolCall({ connection, name, args: args ?? {}, lookups });
    if (!verdict.allowed) return errorResult(new Error(verdict.message));
    // One tool answers from several areas: the scope leaves out the pieces of
    // the ones this connection may not read (src/mcp/scope.js).
    return handler(args, { connection, scope: scopeFor(connection) });
  };
}

// The SDK answers two kinds of call by itself, before any handler: a tool that
// is not registered and arguments that do not fit. They are part of what an
// agent wanted and could not do, so they are recorded as the message arrives.
function recordUnreachedCalls(server) {
  const connect = server.connect.bind(server);
  server.connect = (transport) => {
    const before = transport.onmessage;
    transport.onmessage = (message, extra) => {
      before?.(message, extra);
      if (message?.method !== 'tools/call' || message.id === undefined) return;
      const name = message.params?.name;
      const schema = SCHEMAS_OF.get(server).get(name);
      if (schema?.safeParse(message.params?.arguments).success) return;
      recordUnreachedCall({ connection: CONNECTION_OF.get(server), name, reason: schema ? 'invalid_args' : 'missing_token' });
    };
    return connect(transport);
  };
}

// Lo primero que lee cualquier IA que se conecta. Habla de "el estudiante" y no
// de una persona: el mismo servidor sirve a quien lo instale.
export function serverInstructions({ allowActions = false, allowWrites = false } = {}) {
  return [
    'mikampus expone los datos académicos del estudiante en PUCMM, leídos con su propia cuenta y guardados en una base local.',
    'Son dos plataformas: MiCampus, el portal oficial en PeopleSoft (expediente, horario, inscripción, pénsum y notas oficiales), y la PVA, el aula virtual Moodle (tareas, entregas, material, foros, avisos y el libro de notas del profesor), cuyas herramientas llevan pva en el nombre.',
    'Un ciclo se nombra por su STRM, el código numérico de PeopleSoft (ej. 1940), o por su etiqueta.',
    'Empieza por get_overview. Antes de afirmar algo, mira freshness y unknown de la respuesta: lo que aparece en unknown no se sabe y no se estima.',
    'La nota del aula y la del expediente no son la misma: lee el recurso mikampus://about, que también es el glosario, antes de mezclarlas.',
    'Cada herramienta pertenece a un área (horario, tareas y notas, pagos, escribir en la PVA...) que el estudiante te permite o no. Si una llamada vuelve con un error de permiso, díselo tal cual y no lo intentes por otro camino: solo él da permisos, en Ajustes o con el CLI.',
    allowWrites
      ? 'El carril de escritura está encendido. Toda herramienta que escribe va en dos pasos: primero el preview (dryRun, el defecto), que no toca el portal y devuelve un confirmToken; muéstraselo completo al estudiante, y solo con su sí explícito a ESE preview vuelve a llamarla con dryRun: false, los mismos argumentos y el token. Nunca ejecutes sin ese sí. Después de ejecutar, reporta lo que dice `verified`, no lo que esperabas. sync_now y get_pva_discussions solo leen y van en un paso.'
      : allowActions
        ? 'El carril de acción está encendido: propose_action nunca ejecuta, y confirm_action exige el código de 6 dígitos que mikampus manda por push al teléfono del estudiante, fuera de esta conversación.'
        : 'Este servidor es de solo lectura: no puede cambiar nada en el portal.',
  ].join(' ');
}

// Las anotaciones del spec MCP para el carril de lectura. readOnlyHint no es
// decorativo: la conexión a la base se abre sin permiso de escritura, así que
// ninguna de estas herramientas puede escribir aunque su código quisiera.
// openWorldHint es false porque contestan desde la base local, no del portal.
export function readAnnotations(tool) {
  return { title: tool.config.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
}

// `connection` is 'laptop' (stdio) or 'connector' (HTTP). Any other value, or
// none, leaves every tool listed and every call refused.
export function createMcpServer({ connection, allowActions = false, allowWrites = false, now = () => new Date() } = {}) {
  assertSchemaReadable();

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: serverInstructions({ allowActions, allowWrites }) }
  );
  CONNECTION_OF.set(server, connection);
  SCHEMAS_OF.set(server, new Map());
  recordUnreachedCalls(server);

  for (const tool of READ_TOOLS) {
    server.registerTool(
      tool.name,
      { ...tool.config, annotations: readAnnotations(tool) },
      gated(server, tool, (args, { scope }) => {
        try {
          return toolResult(tool.run({ ...(args ?? {}), now: now(), scope }));
        } catch (error) {
          return errorResult(error);
        }
      })
    );
  }

  server.registerResource(
    'about',
    'mikampus://about',
    {
      title: 'Glosario y límites de mikampus',
      description:
        'El glosario de PeopleSoft y de PUCMM (STRM, pénsum, índice, LEC/PRA/LAB, classNbr, hold, cmid), qué ciclo usa cada herramienta por defecto, la diferencia entre la nota del aula y la del expediente, y la lista de lo que mikampus NO sabe.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: ABOUT_RESOURCE }] })
  );

  return server;
}

// El carril de escritura, para el cliente que entró con el token de escritura
// (src/mcp/http.js). write.js no abre la base: le pide al agente. Por eso la
// conexión de lectura de este proceso sigue siendo readOnly + query_only.
export async function registerWrites(server) {
  const { WRITE_TOOLS } = await import('./write.js');
  for (const tool of WRITE_TOOLS) {
    server.registerTool(
      tool.name,
      // Las anotaciones las declara cada herramienta en write.js, junto a su
      // descripción: si se deshace, si repetirla cambia algo y si toca el portal.
      tool.config,
      gated(server, tool, async (args, call) => {
        try {
          const { summary, payload, confirmToken } = await tool.run(args ?? {}, call);
          const result = toolResult({ summary, payload });
          // sanitize() borra toda clave que diga "token", y con razón. El
          // confirmToken es la única excepción: es de un solo uso, vence en
          // minutos, está atado a un contenido y no abre nada del portal.
          if (confirmToken) result.structuredContent = { ...result.structuredContent, confirmToken };
          return result;
        } catch (error) {
          const blockers = Array.isArray(error.blockers) && error.blockers.length ? ` ${error.blockers.join(' ')}` : '';
          return errorResult(new Error(`${error.message}${blockers}`));
        }
      })
    );
  }
  return WRITE_TOOLS.map((tool) => tool.name);
}

// El carril de acción se registra aparte y solo si está encendido. Es una
// función distinta a propósito: sin --allow-actions, src/mcp/actions.js ni
// siquiera se importa, así que el proceso tampoco abre una conexión de
// escritura a la base.
export async function registerActions(server) {
  const { ACTION_TOOLS } = await import('./actions.js');
  const { readTicket } = await import('./tickets.js');
  // confirm_action and cancel_action take the area of the ticket they touch.
  const lookups = { ticketKind: (ticketId) => (typeof ticketId === 'string' ? readTicket(ticketId)?.kind ?? null : null) };
  for (const tool of ACTION_TOOLS) {
    server.registerTool(
      tool.name,
      // Como en el carril de escritura, cada herramienta trae sus anotaciones
      // (src/mcp/actions.js).
      tool.config,
      gated(
        server,
        tool,
        async (args, call) => {
          try {
            return toolResult(await tool.run(args ?? {}, call));
          } catch (error) {
            return errorResult(error);
          }
        },
        lookups
      )
    );
  }
  return ACTION_TOOLS.map((tool) => tool.name);
}

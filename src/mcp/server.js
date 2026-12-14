import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { assertSchemaReadable } from './db.js';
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

export function createMcpServer({ allowActions = false, allowWrites = false, now = () => new Date() } = {}) {
  assertSchemaReadable();

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: [
        'mikampus expone los datos académicos locales de Elias en PUCMM.',
        'Empezá por get_overview. Antes de afirmar algo, mirá freshness y unknown de la respuesta:',
        'lo que aparece en unknown no se sabe y no se estima.',
        'Son dos plataformas: MiCampus (expediente, horario, inscripción, notas oficiales) y la PVA,',
        'el Moodle del aula (tareas, entregas, material, avisos y el libro del profesor), con el prefijo get_pva_.',
        'La nota del aula y la del expediente no son la misma: leé el recurso mikampus://about antes de mezclarlas.',
        allowWrites
          ? 'El carril de escritura está encendido. Toda herramienta que escribe va en dos pasos: primero el preview (dryRun, el defecto), que no toca el portal y devuelve un confirmToken; se lo mostrás a Elias completo, y solo con su sí explícito a ESE preview la volvés a llamar con dryRun: false, los mismos argumentos y el token. Nunca ejecutes sin ese sí. Después de ejecutar, reportá lo que dice `verified`, no lo que esperabas. sync_now solo lee y va en un paso.'
          : allowActions
            ? 'El carril de acción está encendido: propose_action nunca ejecuta, y confirm_action exige el código de 6 dígitos que mikampus le manda por push al teléfono de Elias, fuera de esta conversación.'
            : 'Este servidor es de solo lectura: no puede cambiar nada en el portal.',
      ].join(' '),
    }
  );

  for (const tool of READ_TOOLS) {
    server.registerTool(
      tool.name,
      // readOnlyHint no es decorativo: la conexión a la base se abre sin permiso
      // de escritura, así que ninguna de estas herramientas puede escribir
      // aunque su código quisiera.
      { ...tool.config, annotations: { readOnlyHint: true, openWorldHint: false } },
      (args) => {
        try {
          return toolResult(tool.run({ ...(args ?? {}), now: now() }));
        } catch (error) {
          return errorResult(error);
        }
      }
    );
  }

  server.registerResource(
    'about',
    'mikampus://about',
    {
      title: 'Glosario y límites de mikampus',
      description: 'Qué significan STRM, LEC/PRA, un hold unknown, y la lista de lo que mikampus NO sabe.',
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
      {
        ...tool.config,
        annotations: tool.readOnly
          ? { readOnlyHint: true, openWorldHint: true }
          : { readOnlyHint: false, destructiveHint: tool.destructive, openWorldHint: true },
      },
      async (args) => {
        try {
          const { summary, payload, confirmToken } = await tool.run(args ?? {});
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
      }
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
  for (const tool of ACTION_TOOLS) {
    server.registerTool(
      tool.name,
      { ...tool.config, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
      async (args) => {
        try {
          return toolResult(await tool.run(args ?? {}));
        } catch (error) {
          return errorResult(error);
        }
      }
    );
  }
  return ACTION_TOOLS.map((tool) => tool.name);
}

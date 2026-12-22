import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { dataPaths } from '../paths.js';
import { requireScraperMutationSupport } from '../scraperSupport.js';
import { actionPayloadSchema } from '../shared/mcp.ts';
import { ACTION_KIND_AREAS, own } from '../shared/permissions.ts';
import { agentState } from './kino.js';
import { recordWrite } from './permissions.js';
import * as tickets from './tickets.js';

// El carril de ACCIÓN. Apagado por defecto: sin --allow-actions estas
// herramientas ni siquiera se listan, y un agente no puede llamar lo que no ve.
//
// Este proceso no ejecuta nada por su cuenta. No tiene Playwright, no tiene el
// lock del agente y no tiene la credencial del portal (el vault es otro archivo
// y este proceso nunca resuelve su ruta). Lo que hace es pedirle al agente que
// ya está corriendo que ejecute, por la MISMA API HTTP que usa la web. Así hay
// un solo dueño de las escrituras, del rate limit y del audit log.
//
// Si el agente no está corriendo, la herramienta lo dice y no se degrada a
// hacerlo por su cuenta.

const SESSION_COOKIE = 'mikampus_session';
const CSRF_HEADER = 'x-csrf-token';
const SESSION_TTL_MS = 2 * 60_000;

const SYNC_ROUTES = {
  mySchedule: '/api/my-schedule/sync',
  cart: '/api/cart/sync',
  grades: '/api/grades/sync',
  advisement: '/api/pensum/sync',
  holds: '/api/holds/sync',
  enrollmentWindows: '/api/enrollment-windows/sync',
};

function agentTokenValue() {
  const configured = process.env.MIKAMPUS_AGENT_TOKEN;
  if (configured) return configured.trim();
  const file = process.env.MIKAMPUS_AGENT_TOKEN_FILE || path.join(dataPaths().runtime, 'agent.token');
  return fs.readFileSync(file, 'utf8').trim();
}

async function agentBaseUrl() {
  const state = agentState();
  if (!state.running || !state.port) {
    throw new Error('El agente de mikampus no está corriendo: arráncalo y vuelve a confirmar. No se ejecutó nada.');
  }
  const base = `http://127.0.0.1:${state.port}`;
  const response = await fetch(`${base}/api/health`, {
    headers: { 'x-mikampus-agent-token': agentTokenValue() },
    signal: AbortSignal.timeout(1500),
  });
  if (!response.ok) throw new Error('El agente respondió pero rechazó el healthcheck autenticado.');
  return base;
}

// La API mutante del agente exige cookie de sesión y CSRF, que es lo correcto
// para un browser y lo que un proceso MCP no tiene. En vez de abrir un bypass de
// autenticación en el servidor, este módulo emite una sesión local propia, la
// usa por dos minutos y la revoca. Puede hacerlo porque ya tiene permiso de
// escritura sobre la base, o sea sobre el mismo directorio 0700 donde vive todo:
// no gana ningún privilegio que no tuviera. Lo que SÍ agrega la segunda barrera
// es el código de confirmación fuera de banda, sin el cual nada se ejecuta.
async function withLocalSession(run) {
  const db = new DatabaseSync(dataPaths().db);
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  try {
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)').run(
      tokenHash,
      1,
      csrf,
      new Date(Date.now() + SESSION_TTL_MS).toISOString()
    );
    return await run({ token, csrf });
  } finally {
    db.prepare("UPDATE sessions SET revoked_at = datetime('now') WHERE token_hash = ?").run(tokenHash);
    db.close();
  }
}

// This lane opens a short web session of its own, which could reach the whole
// API of the app. Only the routes `execute` uses go out, so an agent never
// touches its own grants, its record or anything else the student does.
const AGENT_ROUTES = new Set([...Object.values(SYNC_ROUTES), '/api/search/add', '/api/enroll', '/api/my-schedule/drop', '/api/pva/foro/responder']);
const SUBMISSION_ROUTE = /^\/api\/pva\/tarea\/\d+\/(guardar|entregar)(?![\s\S])/;

export function assertAgentRoute(route) {
  if (AGENT_ROUTES.has(route) || SUBMISSION_ROUTE.test(route)) return;
  throw new Error('Un agente no llega a esa parte de mikampus: solo el estudiante la usa. No se ejecutó nada.');
}

export async function callAgent(base, route, body, credentials, fetchImpl = fetch) {
  assertAgentRoute(route);
  const host = new URL(base).host;
  const response = await fetchImpl(`${base}${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `${SESSION_COOKIE}=${credentials.token}`,
      [CSRF_HEADER]: credentials.csrf,
      origin: `http://${host}`,
      host,
    },
    body: JSON.stringify(body ?? {}),
    // El scraping contra PeopleSoft es lento: un enroll son decenas de segundos.
    signal: AbortSignal.timeout(180_000),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (!response.ok) throw new Error(parsed?.error ?? `El agente respondió ${response.status}`);
  return parsed ?? {};
}

// Whether the platform took it, from what the agent answers. Null: nobody knows.
function takenBy(kind, result) {
  if (kind === 'add_to_cart') return true;
  const said = kind.startsWith('pva_') ? result.sent : result.ok;
  return typeof said === 'boolean' ? said : null;
}

// `onSent` hears how a write ended, once it left for the agent.
async function execute(payload, onSent) {
  const base = await agentBaseUrl();
  return withLocalSession(async (credentials) => {
    const send = async (route, body) => {
      let taken = null;
      try {
        const result = await callAgent(base, route, body, credentials);
        taken = takenBy(payload.kind, result);
        return result;
      } finally {
        onSent(taken);
      }
    };
    switch (payload.kind) {
      case 'sync': {
        const done = [];
        for (const dataset of payload.datasets) {
          const route = own(SYNC_ROUTES, dataset);
          if (!route) throw new Error(`El agente no expone una sincronización para ${dataset}`);
          await callAgent(base, route, {}, credentials);
          done.push(dataset);
        }
        return `Sincronizado: ${done.join(', ')}`;
      }
      case 'add_to_cart': {
        const result = await send('/api/search/add', {
          term: payload.term,
          career: payload.career,
          courseNumber: payload.courseNumber,
          classNbr: payload.classNbr,
          relatedClassNbr: payload.relatedClassNbr ?? undefined,
        });
        return result.alreadyInCart ? 'ya estaba en el carrito' : 'agregada al carrito';
      }
      case 'enroll_from_cart': {
        const result = await send('/api/enroll', { term: payload.term });
        return JSON.stringify(result);
      }
      case 'drop_class': {
        // El contrato de la baja exige escribir el código exacto de la materia.
        // Se conserva tal cual: es la barrera que ya tenía la app.
        const result = await send('/api/my-schedule/drop', {
          term: payload.term,
          courseCode: payload.courseCode,
          classNbr: payload.classNbr ?? undefined,
          confirmCode: payload.courseCode,
        });
        return result.message ?? (result.ok ? 'baja confirmada' : 'la baja no fue confirmada por el portal');
      }
      // La PVA pasa por las mismas rutas del agente que usa la pantalla, con
      // sus barreras intactas: el nombre escrito, la ventana de entrega y el
      // libro de escrituras valen igual venga de donde venga.
      case 'pva_save_submission': {
        const result = await send(`/api/pva/tarea/${payload.assignmentId}/guardar`, { body: payload.body, confirmName: payload.confirmName });
        return result.sent ? 'entrega guardada en la PVA' : 'la PVA no aceptó la entrega';
      }
      case 'pva_submit_for_grading': {
        const result = await send(
          `/api/pva/tarea/${payload.assignmentId}/entregar`,
          // Fijo en false: si la tarea la exige, el agente local la rechaza y el
          // estudiante la acepta él mismo en la pantalla o en la PVA.
          { confirmName: payload.confirmName, acceptStatement: false }
        );
        return result.sent ? 'entregada para calificar' : 'la PVA no aceptó la entrega';
      }
      case 'pva_forum_reply': {
        const result = await send('/api/pva/foro/responder', {
          postId: payload.postId,
          discussionId: payload.discussionId,
          subject: payload.subject,
          message: payload.message,
          forumName: payload.forumName,
        });
        return result.sent ? `publicado (post ${result.postId ?? 'sin id'})` : 'no se publicó';
      }
      default:
        throw new Error(`Acción desconocida: ${payload.kind}`);
    }
  });
}

export const ACTION_TOOLS = [
  {
    name: 'propose_action',
    config: {
      title: 'Proponer una acción',
      description:
        'Crea un ticket para una acción sobre el portal (sync, carrito, inscripción, baja o entrega en la PVA) y NO la ejecuta: devuelve un resumen redactado por mikampus y el ticketId que pide confirm_action. Si la acción cambia la matrícula, mikampus manda un código de 6 dígitos por notificación push al teléfono del estudiante; pídeselo a él, porque en esta conversación nunca aparece. Sin ningún teléfono suscrito, falla y no propone nada.',
      // Crea un ticket local y manda una push: escribe, pero no destruye nada.
      annotations: { title: 'Proponer una acción', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      inputSchema: { payload: actionPayloadSchema },
    },
    async run({ payload }) {
      const parsed = actionPayloadSchema.parse(payload);
      // El bloqueo por portal incompatible es del scraper de PeopleSoft. La PVA
      // es REST y otra fuente: un portal roto no tiene por qué frenarla.
      if (parsed.kind !== 'sync' && !parsed.kind.startsWith('pva_')) requireScraperMutationSupport();
      const ticket = await tickets.createTicket(parsed);
      return {
        summary: `${ticket.summary} ${ticket.requiresCode ? `Pídele al estudiante el código de 6 dígitos que le llegó al teléfono (${ticket.deliveredVia.join(', ')}). Vence ${ticket.expiresAt}.` : 'Confirma con confirm_action.'}`,
        payload: ticket,
      };
    },
  },
  {
    name: 'confirm_action',
    config: {
      title: 'Confirmar y ejecutar una acción',
      description:
        'Ejecuta en el portal un ticket pendiente de propose_action. Las acciones que cambian la matrícula exigen el código de 6 dígitos que le llegó al estudiante por push; el ticket es de un solo uso, vence a los tres minutos y tres códigos errados lo cancelan. Lo ejecutado no se deshace desde aquí, y cada intento errado queda en el registro de auditoría de mikampus.',
      annotations: {
        title: 'Confirmar y ejecutar una acción',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: {
        ticketId: z.string().describe('El ticketId que devolvió propose_action'),
        code: z.string().optional().describe('Los 6 dígitos que mikampus le mandó por push al estudiante'),
      },
    },
    async run({ ticketId, code }, { connection } = {}) {
      const payload = tickets.authorize(ticketId, code ?? null);
      const note = (ok) => recordWrite({ connection, tool: 'confirm_action', action: payload.kind, area: own(ACTION_KIND_AREAS, payload.kind), ok });
      try {
        const result = await execute(payload, note);
        const settled = tickets.settle(ticketId, { ok: true, result });
        return { summary: `Ejecutado: ${settled.summary} Respuesta del portal: ${result}`, payload: { ...settled, result } };
      } catch (error) {
        tickets.settle(ticketId, { ok: false, result: error.message });
        throw error;
      }
    },
  },
  {
    name: 'cancel_action',
    config: {
      title: 'Cancelar una acción propuesta',
      description:
        'Descarta un ticket pendiente sin ejecutarlo. Úsala cuando el estudiante no confirma o cambia de idea; un ticket sin confirmar también vence solo a los tres minutos.',
      annotations: {
        title: 'Cancelar una acción propuesta',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: { ticketId: z.string().describe('El ticketId que devolvió propose_action') },
    },
    async run({ ticketId }) {
      const ticket = tickets.cancelTicket(ticketId);
      return { summary: `Cancelado: ${ticket.summary}`, payload: ticket };
    },
  },
  {
    name: 'list_pending_actions',
    config: {
      title: 'Acciones propuestas sin resolver',
      description:
        'Lista los tickets propuestos que siguen sin confirmar ni cancelar, con su resumen y cuándo vencen. Úsala para retomar una confirmación o antes de proponer otra acción; un ticket vive tres minutos, así que una lista vacía puede ser uno que ya venció.',
      annotations: {
        title: 'Acciones propuestas sin resolver',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {},
      outputSchema: z.object({ pending: z.array(z.object({}).passthrough()) }),
    },
    async run(args, { scope } = {}) {
      // A ticket's summary belongs to the area of its kind, like the ticket.
      const pending = tickets.listPending().filter((ticket) => {
        const area = own(ACTION_KIND_AREAS, ticket.kind);
        return area !== undefined && (!scope || scope.may(area));
      });
      const left = scope?.note();
      return {
        summary: `${pending.length === 0 ? 'No hay acciones pendientes.' : `${pending.length} acción(es) esperando confirmación.`}${left ? ` ${left.reason}` : ''}`,
        payload: { pending },
      };
    },
  },
];

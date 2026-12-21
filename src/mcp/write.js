import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { dataPaths } from '../paths.js';
import { agentState } from './kino.js';

// Las herramientas de ESCRITURA del MCP.
//
// Este archivo no escribe nada por su cuenta. No abre la base con permiso de
// escritura, no tiene Playwright, ni la contraseña del portal, ni el token de
// la PVA. Lo que hace es pedirle al agente de mikampus, por loopback y con el
// token del agente, que prepare o ejecute (src/writeLane.js). Así la conexión
// de lectura del MCP sigue siendo de solo lectura aunque este carril esté
// encendido, y no se abre una segunda sesión del portal.
//
// Se registra solo cuando el cliente entró con el token de escritura
// (src/mcp/http.js). Con el de lectura estas herramientas no se listan.
//
// Toda escritura son dos llamadas a la misma herramienta:
//   1. dryRun (por defecto): no toca el portal. Devuelve qué se va a mandar,
//      a dónde, si se puede deshacer, y un confirmToken de un solo uso que
//      vence en 10 minutos y está atado a ese contenido exacto.
//   2. dryRun: false con ese confirmToken y los MISMOS argumentos. Si algo
//      cambió, el agente lo rechaza.
// Entre las dos va el sí explícito del estudiante al preview. No se pide en otro
// lado: es la conversación.

const AGENT_TIMEOUT_MS = 5 * 60_000;

function agentToken() {
  const configured = process.env.MIKAMPUS_AGENT_TOKEN;
  if (configured) return configured.trim();
  const file = process.env.MIKAMPUS_AGENT_TOKEN_FILE || path.join(dataPaths().runtime, 'agent.token');
  return fs.readFileSync(file, 'utf8').trim();
}

export async function callLane(route, body, { method = 'POST', fetchImpl = fetch } = {}) {
  const state = agentState();
  if (!state.running || !state.port) {
    throw new Error('El agente de mikampus no está corriendo, así que no se ejecutó nada. Arrancá mikampus.service.');
  }
  const response = await fetchImpl(`http://127.0.0.1:${state.port}/api/agente${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-mikampus-agent-token': agentToken() },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const error = new Error(parsed?.error ?? `El agente respondió ${response.status}`);
    error.blockers = parsed?.blockers ?? null;
    throw error;
  }
  return parsed ?? {};
}

// ── Lo común a toda herramienta de escritura ───────────────────────────────

const twoStep = {
  dryRun: z
    .boolean()
    .default(true)
    .describe('true (por defecto): solo el preview, no toca el portal. false: ejecuta, y exige confirmToken.'),
  confirmToken: z
    .string()
    .optional()
    .describe(
      'El confirmToken del preview: de un solo uso, vence en 10 minutos y está atado a esos argumentos. Solo después del sí explícito del estudiante a ESE preview; un sí general o anterior no vale.'
    ),
};

// Una sola oración, para que la descripción completa quepa en 600 caracteres:
// el detalle del token vive en el parámetro confirmToken y en las instrucciones
// del servidor.
const ASK =
  'Va en dos pasos: llámala sin dryRun para el preview, muéstraselo completo al estudiante y ejecuta (dryRun: false, los mismos argumentos y el confirmToken) solo con su sí explícito a ese preview.';

// Las anotaciones del spec MCP. readOnlyHint es false en todas las de SPECS
// aunque el preview no escriba, porque la herramienta como tal sí escribe.
// idempotentHint dice si repetir la misma ejecución deja el mismo estado (un
// interruptor, quitar del carrito) o hace algo de nuevo (publicar, inscribir).
// openWorldHint es true cuando el agente va a un portal; las que solo cambian
// un ajuste o un disparo de mikampus lo declaran false.
function annotationsOf({ title, readOnly = false, destructive = false, idempotent = false, openWorld = true }) {
  return readOnly
    ? { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld }
    : { title, readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: openWorld };
}

const fileShape = z.object({
  name: z.string().describe('Nombre con extensión, como lo va a ver el profesor'),
  text: z.string().optional().describe('Contenido de texto plano (un .py, .md, .txt)'),
  base64: z.string().optional().describe('Contenido binario en base64'),
  path: z.string().optional().describe('Ruta relativa dentro de la carpeta de entregas del servidor (~/mikampus-entregas)'),
  mimetype: z.string().optional(),
});

const SPECS = [
  {
    name: 'pva_save_submission',
    title: 'Guardar una entrega en la PVA (texto y/o archivos)',
    destructive: true,
    description:
      'Sube texto en línea y/o archivos a una tarea de la PVA. Si la tarea tiene etapa de borrador, queda como borrador y se deshace pisándolo con otro guardado; si NO la tiene, ya es la entrega final y solo el profesor la reabre: el preview lo dice en `modo`. Se detiene si la tarea exige la declaración de autoría.',
    shape: {
      assignmentId: z.number().int().describe('assignmentId de get_pva_assignment o get_pva_due'),
      text: z.string().optional().describe('Texto en línea, si la tarea lo acepta'),
      files: z.array(fileShape).max(20).optional(),
    },
  },
  {
    name: 'pva_submit_for_grading',
    title: 'Enviar una tarea para calificar',
    destructive: true,
    description:
      'Envía para calificar el borrador que pva_save_submission ya guardó en una tarea de la PVA. NO se puede deshacer: cierra la entrega hasta que el profesor la reabra. Se detiene si la tarea exige aceptar la declaración de autoría, que el estudiante acepta él mismo en la PVA.',
    shape: { assignmentId: z.number().int().describe('assignmentId de get_pva_assignment o get_pva_due') },
  },
  {
    name: 'pva_forum_reply',
    title: 'Responder en un foro de la PVA',
    destructive: true,
    description:
      'Publica una respuesta a un mensaje de un foro de la PVA; para abrir un tema nuevo, pva_forum_new_discussion. NO se puede deshacer: la ve todo el curso y mikampus no la borra.',
    shape: {
      postId: z.number().int().describe('El mensaje al que se responde, de get_pva_forum o get_pva_discussions'),
      subject: z.string().optional().describe('Por defecto "Re: <asunto original>"'),
      message: z.string().describe('El texto que se publica, tal cual'),
    },
  },
  {
    name: 'pva_forum_new_discussion',
    title: 'Abrir un tema nuevo en un foro de la PVA',
    destructive: true,
    description:
      'Abre una discusión nueva en un foro de la PVA que deja a los estudiantes abrir temas (el tablón de anuncios no); para responder a una existente, pva_forum_reply. NO se puede deshacer: la ve todo el curso.',
    shape: {
      forumId: z.number().int().describe('El foro, de get_pva_forum'),
      subject: z.string().describe('El título del tema'),
      message: z.string().describe('El texto que se publica, tal cual'),
    },
  },
  {
    name: 'pva_message_teacher',
    title: 'Mensaje privado a un profesor por la PVA',
    destructive: true,
    description:
      'Manda un mensaje privado por la mensajería de la PVA al docente de un aula, el que publica sus anuncios. NO se puede deshacer: le llega al profesor. Si el aula tiene más de un docente, el preview los lista y hay que elegir teacherUserId.',
    shape: {
      courseId: z.number().int().describe('courseId del aula, de get_pva_courses'),
      teacherUserId: z.number().int().optional().describe('El docente, cuando el preview lista más de uno'),
      message: z.string().describe('El texto del mensaje, tal cual'),
    },
  },
  {
    name: 'pva_mark_notifications_read',
    title: 'Marcar avisos de la PVA como leídos',
    destructive: false,
    idempotent: true,
    description:
      'Marca como leídos avisos de la campanita de la PVA, por notificationIds o todos los sin leer con allUnread. No se puede deshacer (la PVA no tiene "no leído") y se ve también en la web, pero no tiene otra consecuencia.',
    shape: {
      notificationIds: z.array(z.number().int()).optional().describe('Los ids de get_pva_announcements'),
      allUnread: z.boolean().optional().describe('true marca todos los que estén sin leer'),
    },
  },
  {
    name: 'micampus_add_to_cart',
    title: 'Mandar una sección al carrito de MiCampus',
    destructive: false,
    description:
      'Agrega una sección exacta al carrito de MiCampus, la lista previa a inscribir; no inscribe, eso es micampus_enroll. Se deshace con micampus_remove_from_cart. Si la materia tiene práctica (PRA), pasa relatedClassNbr o el portal elige una.',
    shape: {
      term: z.string().describe('STRM del ciclo (código numérico de PeopleSoft), ej. 1940'),
      career: z.string().optional().describe('Carrera académica en PeopleSoft; por defecto GRDO (grado)'),
      courseNumber: z.string().describe('Número de catálogo de la materia sin la sigla: 321 para ICC-321'),
      classNbr: z.string().describe('Número de clase de la sección en PeopleSoft (classNbr de find_courses)'),
      relatedClassNbr: z.string().optional().describe('classNbr del componente que va con la sección, por ejemplo su práctica'),
    },
  },
  {
    name: 'micampus_remove_from_cart',
    title: 'Quitar una materia del carrito de MiCampus',
    destructive: false,
    idempotent: true,
    description:
      'Quita una materia del carrito de MiCampus, por classNbr o por courseCode. No toca la matrícula. Se deshace volviéndola a agregar con micampus_add_to_cart si sigue con cupo.',
    shape: {
      classNbr: z.string().optional().describe('Número de clase de la sección en el carrito'),
      courseCode: z.string().optional().describe('Código de la materia, ej. ICC321'),
    },
  },
  {
    name: 'micampus_enroll',
    title: 'Inscribir lo que está en el carrito',
    destructive: true,
    description:
      'Inscribe TODO el carrito de MiCampus. NO se puede deshacer: cambia la matrícula real, y deshacerlo es dar de baja con sus plazos. Antes del clic relee el carrito del portal y, si no es el mismo del preview, no inscribe nada; se detiene si PeopleSoft pide aceptar términos, una declaración o un pago.',
    shape: {},
  },
  {
    name: 'micampus_drop',
    title: 'Dar de baja una materia',
    destructive: true,
    description:
      'Da de baja una materia inscrita en MiCampus. NO se puede deshacer: según la fecha puede dejar una W (marca de retiro) en el récord, el preview trae los plazos, y recuperar el cupo depende de que siga abierto. Se detiene si PeopleSoft pide aceptar algo.',
    shape: {
      term: z.string().describe('STRM del ciclo, ej. 1940'),
      courseCode: z.string().describe('Código exacto, ej. ICC321'),
      classNbr: z.string().optional().describe('Número de clase de la sección, para desambiguar'),
    },
  },
  {
    name: 'micampus_schedule_enroll',
    title: 'Programar la inscripción a una hora',
    destructive: true,
    idempotent: true,
    description:
      'Programa que mikampus inscriba el carrito de MiCampus a una hora exacta, como la apertura de la cita de inscripción, o cancela lo programado con atISO: null. Programar se deshace cancelando antes de la hora; lo que se inscriba a esa hora ya no se deshace, y se inscribe el carrito que haya en ese momento.',
    shape: { atISO: z.string().nullable().describe('ISO con zona, ej. 2027-01-08T08:30:00-04:00; null cancela') },
  },
  {
    name: 'micampus_watch',
    title: 'Vigilar cupo',
    destructive: true,
    idempotent: true,
    description:
      'Enciende o apaga el vigía de cupo, que revisa el cupo de las secciones del carrito y avisa al estudiante. Con autoEnroll: true inscribe solo cuando aparece cupo, sin volver a preguntar, y eso no se deshace; sin autoEnroll solo avisa. Se deshace apagándolo con enabled: false.',
    shape: {
      enabled: z.boolean().describe('true lo enciende, false lo apaga'),
      autoEnroll: z.boolean().optional().describe('Inscribir solo al aparecer cupo; por defecto false. No vale con scope "groups"'),
      appointmentAt: z
        .string()
        .nullable()
        .optional()
        .describe('Hora ISO de la cita de inscripción: antes de ella autoEnroll no inscribe. Sin ella se usa la apertura de la ventana, si tiene hora'),
      scope: z
        .enum(['seats', 'groups', 'both'])
        .optional()
        .describe('seats: cupo en las secciones del carrito; groups: secciones nuevas con cupo, que nunca se inscriben solas; both (por defecto)'),
    },
  },
  {
    name: 'pva_alerts',
    title: 'Avisos push del aula',
    destructive: false,
    idempotent: true,
    openWorld: false,
    description:
      'Elige qué novedades del aula le llegan al estudiante por notificación push (tarea_nueva, tarea_por_vencer, nota_publicada, anuncio, material_nuevo), o las apaga todas con enabled. Se deshace con la misma herramienta; no escribe en ningún portal.',
    shape: {
      enabled: z.boolean().optional().describe('false apaga todos los avisos del aula'),
      kinds: z.record(z.string(), z.boolean()).optional().describe('Tipo por tipo, ej. {"anuncio": true, "material_nuevo": false}'),
    },
  },
];

function previewSummary(result) {
  const lines = [];
  if (!result.ready) {
    lines.push(`No se puede: ${result.blockers.join(' ')}`);
  } else {
    lines.push(`PREVIEW, no se ejecutó nada: ${result.title}. ${result.reversibility.toUpperCase()}. ${result.undo ?? ''}`.trim());
    if (result.warnings.length) lines.push(`Avisos: ${result.warnings.join(' ')}`);
    lines.push(`Muéstrale al estudiante el preview completo (structuredContent.preview). Solo con su sí explícito, llama de nuevo con dryRun: false, los mismos argumentos y confirmToken: ${result.confirmToken} (vence ${result.expiresAt}).`);
  }
  return lines.join('\n');
}

function executionSummary(result) {
  const verified = result.verified === true ? 'VERIFICADO en el portal' : result.verified === false ? 'NO VERIFICADO: el portal no muestra el cambio' : 'sin verificar';
  return `${result.executed ? 'Ejecutado' : 'El portal no lo aceptó'}. ${verified}. ${result.verification ?? ''}\nRespuesta literal del portal: ${result.portalResponse ?? '(vacía)'}`;
}

export const WRITE_TOOLS = [
  {
    name: 'sync_now',
    destructive: false,
    config: {
      title: 'Sincronizar ahora',
      description:
        'Relee ahora fuentes del portal con la sesión que el agente de mikampus ya tiene abierta y actualiza la base local; devuelve qué se actualizó y qué falló. Úsala cuando freshness diga stale o neverSynced antes de afirmar algo. datasets elige fuentes de MiCampus (mySchedule, cart, grades, advisement, holds, enrollmentWindows, academicCalendar, terms) o de la PVA (pvaCourses, pvaContents, pvaAssignments, pvaSubmissions, pvaGrades, pvaCalendar, pvaForums, pvaNotifications, pvaFiles, pvaAlerts), con sus dependencias, y catalog materias puntuales. Solo lee del portal: va en un paso, sin preview.',
      // No es readOnly: escribe la base local. Sí es idempotente: releer dos
      // veces deja lo mismo que releer una.
      annotations: annotationsOf({ title: 'Sincronizar ahora', idempotent: true }),
      inputSchema: {
        datasets: z.array(z.string()).default([]).describe('Las fuentes a releer, por su nombre (ver la descripción)'),
        catalog: z
          .array(z.object({ term: z.string(), courseCode: z.string(), career: z.string().optional() }))
          .max(10)
          .optional()
          .describe('Materias del catálogo a releer, ej. [{term: "1940", courseCode: "ICC321"}]'),
      },
    },
    async run({ datasets = [], catalog = [] }) {
      if (!datasets.length && !catalog.length) throw new Error('Pedí al menos una fuente en datasets o una materia en catalog.');
      const result = await callLane('/sync', { datasets, catalog });
      const line = (entry) => `${entry.key ?? `${entry.courseCode} (${entry.term})`}: ${entry.status}${entry.reason ? ` (${entry.reason})` : ''}`;
      const all = [...result.sources, ...result.catalog];
      const updated = all.filter((entry) => entry.status === 'updated').length;
      return {
        summary: `${updated} de ${all.length} actualizadas${result.joinedRunning ? ' (había un sync en curso y se esperó ese)' : ''}. ${all.map(line).join('; ')}`,
        payload: result,
      };
    },
  },
  {
    name: 'get_pva_discussions',
    destructive: false,
    readOnly: true,
    config: {
      title: 'Discusiones de un foro, en vivo',
      description:
        'Lee en vivo de la PVA las discusiones de un foro, con el postId de cada mensaje. Úsala para elegir a qué responder con pva_forum_reply; para leer el foro entero desde la copia local, get_pva_forum. Solo lectura, en un paso; necesita al agente de mikampus corriendo.',
      annotations: annotationsOf({ title: 'Discusiones de un foro, en vivo', readOnly: true }),
      inputSchema: { forumId: z.number().int().describe('El foro, de get_pva_forum') },
    },
    async run({ forumId }) {
      const data = await callLane('/foro/discusiones', { forumId });
      return { summary: `${data.discussions.length} discusión(es) en ${data.forum.name}.`, payload: data };
    },
  },
  ...SPECS.map((spec) => ({
    name: spec.name,
    destructive: spec.destructive,
    config: {
      title: spec.title,
      description: `${spec.description} ${ASK}`,
      annotations: annotationsOf(spec),
      inputSchema: { ...spec.shape, ...twoStep },
    },
    async run({ dryRun = true, confirmToken, ...args }) {
      if (dryRun) {
        const result = await callLane('/prepare', { kind: spec.name, args });
        return { summary: previewSummary(result), payload: result, confirmToken: result.confirmToken ?? null };
      }
      if (!confirmToken) throw new Error('dryRun: false exige el confirmToken del preview que el estudiante aprobó.');
      const result = await callLane('/execute', { kind: spec.name, args, confirmToken });
      return { summary: executionSummary(result), payload: result };
    },
  })),
];

export const WRITE_TOOL_NAMES = WRITE_TOOLS.map((tool) => tool.name);

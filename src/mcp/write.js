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
// Entre las dos va el sí explícito de Elias al preview. No se pide en otro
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
    .describe('El confirmToken del preview. Solo después del sí explícito de Elias a ESE preview.'),
};

const ASK =
  'Primero llamala sin dryRun para el preview y mostrale a Elias el preview completo. Ejecutá (dryRun: false con el confirmToken y los mismos argumentos) SOLO con su sí explícito a ese preview; un sí general o anterior no vale. Si cambia algo, pedí un preview nuevo.';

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
      'Sube texto en línea y/o archivos a una tarea de la PVA. Si la tarea tiene etapa de borrador, queda como borrador y se puede volver a guardar encima (se deshace pisándolo); si NO la tiene, esto YA es la entrega final y no se deshace sin que el profesor la reabra: el preview lo dice en `modo`. Se detiene si la tarea exige la declaración de autoría.',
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
      'Envía para calificar el borrador ya guardado de una tarea. NO se puede deshacer: cierra la entrega hasta que el profesor la reabra. Acción separada de guardar el borrador. Se detiene si la tarea exige aceptar la declaración de autoría: eso lo hace Elias en la plataforma.',
    shape: { assignmentId: z.number().int() },
  },
  {
    name: 'pva_forum_reply',
    title: 'Responder en un foro de la PVA',
    destructive: true,
    description:
      'Publica una respuesta a un post de un foro de la PVA. NO se puede deshacer: lo ve el curso entero y no se borra desde mikampus. El postId sale de get_pva_forum o de get_pva_discussions.',
    shape: {
      postId: z.number().int(),
      subject: z.string().optional().describe('Por defecto "Re: <asunto original>"'),
      message: z.string().describe('El texto que se publica, tal cual'),
    },
  },
  {
    name: 'pva_forum_new_discussion',
    title: 'Abrir un tema nuevo en un foro de la PVA',
    destructive: true,
    description:
      'Abre una discusión nueva en un foro de la PVA donde el estudiante puede abrir temas (no en el de anuncios). NO se puede deshacer: lo ve el curso entero.',
    shape: { forumId: z.number().int(), subject: z.string(), message: z.string() },
  },
  {
    name: 'pva_message_teacher',
    title: 'Mensaje privado a un profesor por la PVA',
    destructive: true,
    description:
      'Manda un mensaje privado por la mensajería de la PVA al docente de un aula (el que publica los anuncios de esa aula). NO se puede deshacer: le llega al profesor. Si el aula tiene más de un docente, el preview los lista y hay que elegir teacherUserId.',
    shape: {
      courseId: z.number().int().describe('courseId del aula, de get_pva_courses'),
      teacherUserId: z.number().int().optional(),
      message: z.string(),
    },
  },
  {
    name: 'pva_mark_notifications_read',
    title: 'Marcar avisos de la PVA como leídos',
    destructive: false,
    description:
      'Marca como leídos avisos de la campanita de la PVA, por id o todos los sin leer. No se puede deshacer (la PVA no tiene "no leído") y se refleja también en la web, pero no tiene otra consecuencia.',
    shape: { notificationIds: z.array(z.number().int()).optional(), allUnread: z.boolean().optional() },
  },
  {
    name: 'micampus_add_to_cart',
    title: 'Mandar una sección al carrito de MiCampus',
    destructive: false,
    description:
      'Agrega una sección exacta al carrito de MiCampus. No inscribe. Se deshace con micampus_remove_from_cart. Si la materia tiene práctica, pasá relatedClassNbr o el portal elige una.',
    shape: {
      term: z.string().describe('STRM del ciclo, ej. 1940'),
      career: z.string().optional().describe('Por defecto GRDO'),
      courseNumber: z.string().describe('Número de catálogo, ej. 321'),
      classNbr: z.string().describe('NRC de la sección'),
      relatedClassNbr: z.string().optional(),
    },
  },
  {
    name: 'micampus_remove_from_cart',
    title: 'Quitar una materia del carrito de MiCampus',
    destructive: false,
    description: 'Quita una materia del carrito. No toca la matrícula. Se deshace volviéndola a agregar si sigue con cupo.',
    shape: { classNbr: z.string().optional(), courseCode: z.string().optional() },
  },
  {
    name: 'micampus_enroll',
    title: 'Inscribir lo que está en el carrito',
    destructive: true,
    description:
      'Inscribe TODO el carrito de MiCampus. NO se puede deshacer: cambia la matrícula real (deshacer es dar de baja, con sus plazos). Antes del clic relee el carrito del portal y, si no es el mismo del preview, no inscribe nada. Se detiene si PeopleSoft pide aceptar términos, una declaración o un pago.',
    shape: {},
  },
  {
    name: 'micampus_drop',
    title: 'Dar de baja una materia',
    destructive: true,
    description:
      'Da de baja una materia inscrita. NO se puede deshacer: puede dejar una W en el récord según la fecha (el preview trae los plazos) y recuperar el cupo depende de que siga abierto. Se detiene si PeopleSoft pide aceptar algo.',
    shape: { term: z.string(), courseCode: z.string().describe('Código exacto, ej. ICC321'), classNbr: z.string().optional() },
  },
  {
    name: 'micampus_schedule_enroll',
    title: 'Programar la inscripción a una hora',
    destructive: true,
    description:
      'Programa que mikampus inscriba el carrito a una hora exacta (o la cancela con atISO: null). Programar se deshace cancelando antes de la hora; lo que se inscriba a esa hora ya no se deshace, y se inscribe el carrito que haya en ese momento.',
    shape: { atISO: z.string().nullable().describe('ISO con zona, ej. 2027-01-08T08:30:00-04:00; null cancela') },
  },
  {
    name: 'micampus_watch',
    title: 'Vigilar cupo',
    destructive: true,
    description:
      'Enciende o apaga el vigía de cupo. Con autoEnroll: true inscribe solo cuando aparece cupo, sin volver a preguntar, y eso no se deshace; sin autoEnroll solo avisa. Apagarlo se hace con enabled: false.',
    shape: {
      enabled: z.boolean(),
      autoEnroll: z.boolean().optional(),
      appointmentAt: z.string().nullable().optional(),
      scope: z.enum(['seats', 'groups', 'both']).optional(),
    },
  },
  {
    name: 'pva_alerts',
    title: 'Avisos push del aula',
    destructive: false,
    description:
      'Enciende o apaga qué novedades del aula le llegan a Elias por push (tarea_nueva, tarea_por_vencer, nota_publicada, anuncio, material_nuevo). Se deshace con la misma herramienta; no escribe en ningún portal.',
    shape: { enabled: z.boolean().optional(), kinds: z.record(z.string(), z.boolean()).optional() },
  },
];

function previewSummary(result) {
  const lines = [];
  if (!result.ready) {
    lines.push(`No se puede: ${result.blockers.join(' ')}`);
  } else {
    lines.push(`PREVIEW, no se ejecutó nada: ${result.title}. ${result.reversibility.toUpperCase()}. ${result.undo ?? ''}`.trim());
    if (result.warnings.length) lines.push(`Avisos: ${result.warnings.join(' ')}`);
    lines.push(`Mostrale a Elias el preview completo (structuredContent.preview). Solo con su sí explícito, llamá de nuevo con dryRun: false, los mismos argumentos y confirmToken: ${result.confirmToken} (vence ${result.expiresAt}).`);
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
        'Fuerza un sync de una o varias fuentes con la sesión que el agente ya tiene, sin abrir otra: mySchedule, cart, grades, advisement, holds, enrollmentWindows, academicCalendar, terms, pvaCourses, pvaContents, pvaAssignments, pvaSubmissions, pvaGrades, pvaCalendar, pvaForums, pvaNotifications, pvaFiles, pvaAlerts (arrastra sus dependencias), y catalog para el catálogo de materias puntuales. Solo lee del portal: no hace falta preview ni confirmación. Devuelve qué se actualizó y qué falló.',
      inputSchema: {
        datasets: z.array(z.string()).default([]),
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
        'Lee ahora de la PVA las discusiones de un foro, con el postId al que se responde. Solo lectura; sirve para elegir a qué responder con pva_forum_reply.',
      inputSchema: { forumId: z.number().int() },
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
      inputSchema: { ...spec.shape, ...twoStep },
    },
    async run({ dryRun = true, confirmToken, ...args }) {
      if (dryRun) {
        const result = await callLane('/prepare', { kind: spec.name, args });
        return { summary: previewSummary(result), payload: result, confirmToken: result.confirmToken ?? null };
      }
      if (!confirmToken) throw new Error('dryRun: false exige el confirmToken del preview que Elias aprobó.');
      const result = await callLane('/execute', { kind: spec.name, args, confirmToken });
      return { summary: executionSummary(result), payload: result };
    },
  })),
];

export const WRITE_TOOL_NAMES = WRITE_TOOLS.map((tool) => tool.name);

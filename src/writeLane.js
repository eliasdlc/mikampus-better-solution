import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import { db, logAction } from './db.js';
import { LOCAL_USER_ID } from './users.js';
import { hasCredential } from './credentialStore.js';
import { agentHealthAuthorized } from './runtime.js';
import { withPage } from './session.js';
import * as scheduler from './scheduler.js';
import { requireScraperMutationSupport } from './scraperSupport.js';
import { SOURCES, runSync, pendingSync, markSourceSynced } from './syncOrchestrator.js';
import { readCart, saveCart, syncCart, removeFromCart } from './peoplesoft/cart.js';
import { addExactSectionToCart } from './peoplesoft/classSearch.js';
import { dropClass } from './peoplesoft/dropClass.js';
import { readSchedule, syncSchedule, removeEnrollmentCourse } from './peoplesoft/mySchedule.js';
import { readClassDropDeadlines } from './peoplesoft/enrollmentDeadlines.js';
import { syncCatalogCourse, readCatalog } from './peoplesoft/catalog.js';
import { readTerms, reconcileTerms } from './terms.js';
import {
  previewSubmission,
  saveSubmission,
  submitForGrading,
  replyToDiscussion,
  startDiscussion,
  postForWrite,
  forumForWrite,
  discussionPosts,
  listDiscussions,
} from './moodle/writes.js';
import { saveSubmissionStatus } from './moodle/assignments.js';
import { callPva } from './moodle/session.js';
import {
  previewMessage,
  sendTeacherMessage,
  conversationWith,
  notificationsForRead,
  markNotificationsRead,
  refetchNotificationReads,
} from './moodle/messages.js';
import { ALERT_KINDS, alertPrefs, setAlertPrefs } from './moodle/alerts.js';
import { assertRecordable, noteAgentEvent } from './agentLog.js';
import { checkLaneCall } from './permissions.js';
import { CONNECTION_HEADER, own, TOOL_AREAS } from './shared/permissions.ts';

// El carril de ESCRITURA que usa el MCP, dentro del agente.
//
// El agente es el único dueño de la sesión del portal, de Playwright y del
// token de la PVA. El proceso MCP (src/mcp/http.js) no tiene nada de eso y no
// lo va a tener: lo que hace es pedirle a este router que prepare o ejecute,
// con el token del agente, por loopback. Así no se abre una segunda sesión
// del portal y hay un solo lugar donde vive cada escritura.
//
// Toda escritura son DOS pasos, y el segundo no existe sin el primero:
//
//   1. prepare: arma exactamente lo que se va a mandar (texto, archivos con su
//      nombre y sha256, destino, materia, si es borrador o final, y en
//      inscripción la sección y su efecto) SIN escribir en el portal, y emite
//      un confirmToken. El token es de un solo uso, vence en minutos y está
//      atado al digest de ese contenido.
//   2. execute: recibe los mismos argumentos y el token. Vuelve a preparar, y
//      si el digest no es el mismo (cambió el texto, un archivo, o el carrito
//      del portal ya no es el que se mostró) se rechaza y el token se quema.
//
// El sí lo da el estudiante en la conversación, al ver el preview. El token no es esa
// confirmación: es lo que garantiza que lo que se ejecuta es exactamente lo
// que él vio.
//
// Después de ejecutar, se lee el portal de nuevo y se reporta lo que dice. El
// recibo va al action_log con la respuesta literal del portal, que es lo que
// get_activity muestra. Nada de esto devuelve contraseñas, cookies ni tokens
// del portal: no pasan por este archivo.
//
// Lo que no hace, y no es un olvido: pagar, aceptar términos, firmar o
// certificar. Una tarea que exige la declaración de autoría se detiene, y la
// confirmación de PeopleSoft que pida algo de eso también
// (src/peoplesoft/consentGate.js).

export const TOKEN_TTL_MS = 10 * 60_000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_RESPONSE = 4000;

// ── confirmTokens ──────────────────────────────────────────────────────────

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

/** JSON con las claves ordenadas: el mismo contenido da el mismo digest. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

// En memoria y no en la base: vencen en minutos, y un reinicio del agente
// que los invalide es lo correcto. Se guarda el hash del token, no el token.
const tokens = new Map();

export function issueToken(kind, digest, { now = Date.now() } = {}) {
  for (const [key, entry] of tokens) if (entry.expiresAt <= now) tokens.delete(key);
  const token = `ct_${crypto.randomBytes(24).toString('base64url')}`;
  const expiresAt = now + TOKEN_TTL_MS;
  tokens.set(sha256(token), { kind, digest, expiresAt });
  return { confirmToken: token, expiresAt: new Date(expiresAt).toISOString() };
}

/**
 * Gasta el token. Se borra ANTES de comparar: un token que se presentó con el
 * contenido equivocado ya no sirve, y dos execute simultáneos con el mismo
 * token no pueden pasar los dos.
 */
export function consumeToken(token, kind, digest, { now = Date.now() } = {}) {
  const key = sha256(String(token ?? ''));
  const entry = tokens.get(key);
  tokens.delete(key);
  if (!entry) throw laneError('confirmToken desconocido o ya usado. Pide un preview nuevo.', 409);
  if (entry.expiresAt <= now) throw laneError('El confirmToken venció. Pide un preview nuevo y muéstraselo al estudiante.', 409);
  if (entry.kind !== kind) throw laneError('Ese confirmToken es de otra acción.', 409);
  if (entry.digest !== digest) {
    throw laneError(
      'El contenido cambió desde el preview (texto, archivos, destino o el estado del portal). No se ejecutó nada: pide un preview nuevo.',
      409
    );
  }
}

// The student's grants, judged here too: the agent token opens this lane, and
// it does not say what the student allowed. `name` is the MCP tool of the call.
function assertGranted(req, name, args) {
  const verdict = checkLaneCall(req.lane.userId, { connection: req.headers[CONNECTION_HEADER], name, args });
  if (verdict.allowed) {
    req.lane.connection = req.headers[CONNECTION_HEADER];
    return;
  }
  noteAgentEvent(req.lane.userId, { tool: name, connection: req.headers[CONNECTION_HEADER], area: verdict.area, outcome: 'refused', reason: verdict.reason });
  // A refused execute burns its token: granting again needs a new preview.
  tokens.delete(sha256(String(req.body?.confirmToken ?? '')));
  throw laneError(verdict.message, 403);
}

// A write that went out, for the student's record: only its name and its end.
function writeRow(ctx, kind, ok) {
  const outcome = ok === true ? 'done' : ok === false ? 'failed' : 'unknown';
  return { what: 'write', connection: ctx.connection, tool: kind, area: own(TOOL_AREAS, kind), phase: 'execute', outcome };
}

function noteWrite(ctx, kind, ok) {
  noteAgentEvent(ctx.userId, writeRow(ctx, kind, ok));
}

function laneError(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

const clip = (value) => {
  const out = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  return out.length > MAX_RESPONSE ? `${out.slice(0, MAX_RESPONSE)}…` : out;
};

// ── Archivos ───────────────────────────────────────────────────────────────

// Un archivo llega de tres formas: texto (un .py o un .md que el modelo
// escribió), base64, o una ruta dentro de la carpeta de entregas de este
// equipo. La ruta no puede salir de esa carpeta: ni con "..", ni con un
// enlace simbólico.
export function uploadRoot(env = process.env) {
  return path.resolve(env.MIKAMPUS_UPLOAD_ROOT || path.join(os.homedir(), 'mikampus-entregas'));
}

const fileSchema = z
  .object({
    name: z.string().min(1).max(200),
    text: z.string().optional(),
    base64: z.string().optional(),
    path: z.string().optional(),
    mimetype: z.string().optional(),
  })
  .refine((file) => [file.text, file.base64, file.path].filter((entry) => entry != null).length === 1, {
    message: 'Cada archivo trae exactamente uno de text, base64 o path',
  });

export function resolveFiles(files = [], { root = uploadRoot() } = {}) {
  return files.map((file) => {
    if (/[\\/]/.test(file.name) || file.name.startsWith('.')) throw laneError(`Nombre de archivo inválido: ${file.name}`);
    let bytes;
    let source;
    if (file.text != null) {
      bytes = Buffer.from(file.text, 'utf8');
      source = 'texto';
    } else if (file.base64 != null) {
      bytes = Buffer.from(file.base64, 'base64');
      source = 'base64';
    } else {
      const wanted = path.resolve(root, file.path);
      let real;
      try {
        real = fs.realpathSync(wanted);
      } catch {
        throw laneError(`No existe ${file.path} dentro de ${root}`);
      }
      const realRoot = fs.existsSync(root) ? fs.realpathSync(root) : root;
      if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) {
        throw laneError(`${file.path} está fuera de la carpeta de entregas (${root})`);
      }
      if (!fs.statSync(real).isFile()) throw laneError(`${file.path} no es un archivo`);
      bytes = fs.readFileSync(real);
      source = `ruta:${path.relative(realRoot, real)}`;
    }
    if (bytes.length === 0) throw laneError(`${file.name} está vacío`);
    if (bytes.length > MAX_FILE_BYTES) throw laneError(`${file.name} pesa más de 25 MB`);
    return { name: file.name, mimetype: file.mimetype ?? null, bytes, sha256: sha256(bytes), size: bytes.length, source };
  });
}

const describeFiles = (files) => files.map(({ name, size, sha256: hash, source, mimetype }) => ({ name, bytes: size, sha256: hash, source, mimetype }));

// ── Lecturas locales que usan los previews ──────────────────────────────────

function courseOf(courseId) {
  if (!courseId) return null;
  return db.prepare('SELECT course_id AS courseId, shortname, fullname FROM pva_course WHERE course_id = ?').get(courseId) ?? null;
}

function sectionFromCatalog(term, classNbr) {
  return (
    db
      .prepare(
        `SELECT c.code, c.title, s.section, s.component, s.instructor, s.meetings,
                (SELECT status || ' ' || COALESCE(seats_open, '?') || '/' || COALESCE(seats_cap, '?') || ' @ ' || captured_at
                 FROM seats_snapshot ss WHERE ss.section_id = s.id ORDER BY captured_at DESC LIMIT 1) AS seats
         FROM sections s JOIN courses c ON c.id = s.course_id WHERE s.term = ? AND s.class_nbr = ?`
      )
      .get(term, classNbr) ?? null
  );
}

/**
 * La verificación de una entrega: se le pregunta a la PVA de nuevo, se asienta
 * y se lee lo asentado. No se reusa el estado que dejó la escritura.
 */
async function readSubmissionAfterWrite(userId, assignmentId) {
  const payload = await callPva('mod_assign_get_submission_status', { assignid: assignmentId });
  saveSubmissionStatus(userId, assignmentId, payload);
  const row = db
    .prepare(
      `SELECT status, attemptnumber AS attempt, timemodified FROM pva_submission
       WHERE user_id = ? AND assignment_id = ? AND is_latest = 1`
    )
    .get(userId, assignmentId);
  if (!row) return null;
  return { status: row.status, attempt: row.attempt, modifiedAt: row.timemodified ? new Date(row.timemodified * 1000).toISOString() : null };
}

function termLabel(term) {
  const found = readTerms().terms?.find?.((entry) => entry.term === term || entry.code === term || entry.label === term);
  return found?.label ?? null;
}

const minutesSince = (iso) => (iso ? Math.round((Date.now() - new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`).getTime()) / 60_000) : null);

function cartBinding(rows) {
  return rows.map((row) => ({ classNbr: row.classNbr, courseCode: row.courseCode, section: row.section, status: row.status }));
}

// ── Las acciones ───────────────────────────────────────────────────────────
//
// Cada una dice: su esquema, si se puede deshacer y cómo, `prepare` (lee lo
// local, nunca escribe en el portal), `execute` (la escritura, con la
// respuesta literal) y `verify` (relee el portal). `bind` es lo que entra al
// digest además de los argumentos: lo que, si cambia, cambia el sentido de la
// confirmación.

const REVERSIBLE = {
  yes: 'se puede deshacer',
  no: 'NO se puede deshacer',
};

export const ACTIONS = {
  pva_save_submission: {
    title: 'Guardar una entrega en la PVA',
    schema: z.object({
      assignmentId: z.number().int(),
      text: z.string().optional(),
      files: z.array(fileSchema).max(20).optional(),
    }),
    prepare(ctx, args) {
      const files = resolveFiles(args.files ?? []);
      const preview = previewSubmission(ctx.userId, args.assignmentId, { body: args.text ?? '', files, purpose: 'guardar' });
      if (!preview) return { blockers: ['Esa tarea no está en el aula sincronizada. Corre sync_now con pvaAssignments.'] };
      const blockers = [...preview.blockers];
      if (!preview.drafts && preview.requiresStatement) {
        blockers.push(
          'Esta tarea no tiene borrador y exige aceptar la declaración de autoría de la PVA. mikampus no acepta declaraciones por nadie: entrégala tú en la plataforma.'
        );
      }
      const course = courseOf(preview.assignment.courseId);
      return {
        blockers,
        warnings: preview.warnings,
        reversible: preview.drafts ? 'yes' : 'no',
        undo: preview.drafts
          ? 'Es un borrador: se puede volver a guardar encima hasta que lo envíes con pva_submit_for_grading.'
          : 'Esta tarea no tiene etapa de borrador: guardar YA es la entrega final. No se deshace sin que el profesor la reabra.',
        preview: {
          destino: 'PVA, tarea',
          materia: course?.shortname ?? null,
          materiaNombre: course?.fullname ?? null,
          tarea: preview.assignment.name,
          assignmentId: preview.assignment.assignmentId,
          venceEn: preview.assignment.dueAt,
          cierraEn: preview.assignment.closesAt,
          modo: preview.drafts ? 'borrador' : 'FINAL (la tarea no tiene borrador)',
          texto: preview.sends.onlineText,
          archivos: describeFiles(files),
          estadoActual: preview.current,
        },
        bind: { name: preview.assignment.name, drafts: preview.drafts, files: files.map((file) => [file.name, file.sha256]) },
        files,
        assignmentName: preview.assignment.name,
        drafts: preview.drafts,
      };
    },
    async execute(ctx, args, prepared) {
      const result = await saveSubmission(ctx.userId, args.assignmentId, {
        body: args.text ?? '',
        files: prepared.files,
        // La confirmación escrita del flujo web es el nombre de la tarea; acá
        // la confirmación es el token atado al preview que el estudiante aprobó.
        confirmName: prepared.assignmentName,
        dryRun: false,
        origin: 'mcp',
      });
      return { ok: result.sent === true, portalResponse: writeResponse(result.writeId), detail: { writeId: result.writeId, warnings: result.warnings } };
    },
    async verify(ctx, args, prepared) {
      const state = await readSubmissionAfterWrite(ctx.userId, args.assignmentId);
      const expected = prepared.drafts ? 'draft' : 'submitted';
      return {
        verified: state?.status === expected,
        state,
        note: state ? `La PVA dice: estado ${state.status}, modificada ${state.modifiedAt}.` : 'No se pudo releer la entrega.',
      };
    },
  },

  pva_submit_for_grading: {
    title: 'Enviar una tarea para calificar',
    schema: z.object({ assignmentId: z.number().int() }),
    prepare(ctx, args) {
      const preview = previewSubmission(ctx.userId, args.assignmentId, { purpose: 'entregar' });
      if (!preview) return { blockers: ['Esa tarea no está en el aula sincronizada. Corre sync_now con pvaAssignments.'] };
      const blockers = [...preview.blockers];
      if (!preview.drafts) blockers.push('Esta tarea no tiene etapa de borrador: lo que se guardó ya está entregado.');
      else if (preview.current?.status !== 'draft') blockers.push('No hay un borrador guardado que enviar. Corre sync_now con pvaSubmissions si acabas de guardar.');
      if (preview.requiresStatement) {
        blockers.push(
          'Esta tarea exige aceptar la declaración de autoría de la PVA. mikampus no acepta declaraciones por nadie: envíala tú en la plataforma.'
        );
      }
      const course = courseOf(preview.assignment.courseId);
      return {
        blockers,
        warnings: preview.warnings,
        reversible: 'no',
        undo: 'Enviar para calificar cierra la entrega. No se deshace sin que el profesor la reabra.',
        preview: {
          destino: 'PVA, tarea',
          materia: course?.shortname ?? null,
          tarea: preview.assignment.name,
          assignmentId: preview.assignment.assignmentId,
          venceEn: preview.assignment.dueAt,
          modo: 'FINAL: enviar el borrador guardado para calificar',
          estadoActual: preview.current,
        },
        bind: { name: preview.assignment.name, current: preview.current },
        assignmentName: preview.assignment.name,
      };
    },
    async execute(ctx, args, prepared) {
      const result = await submitForGrading(ctx.userId, args.assignmentId, {
        confirmName: prepared.assignmentName,
        acceptStatement: false,
        dryRun: false,
        origin: 'mcp',
      });
      return { ok: result.sent === true, portalResponse: writeResponse(result.writeId), detail: { writeId: result.writeId, warnings: result.warnings } };
    },
    async verify(ctx, args) {
      const state = await readSubmissionAfterWrite(ctx.userId, args.assignmentId);
      return {
        verified: state?.status === 'submitted',
        state,
        note: state ? `La PVA dice: estado ${state.status}.` : 'No se pudo releer la entrega.',
      };
    },
  },

  pva_forum_reply: {
    title: 'Responder en un foro de la PVA',
    schema: z.object({ postId: z.number().int(), subject: z.string().max(255).optional(), message: z.string().min(1).max(20_000) }),
    prepare(ctx, args) {
      const post = postForWrite(ctx.userId, args.postId);
      if (!post) return { blockers: ['No conozco ese post. Búscalo con get_pva_forum o get_pva_discussions y usa su postId.'] };
      const blockers = post.forumType === 'news' ? ['Es el foro de anuncios del profesor: no se responde ahí.'] : [];
      return {
        blockers,
        reversible: 'no',
        undo: 'Un post publicado lo ve el curso entero y no se borra desde mikampus.',
        preview: {
          destino: 'PVA, foro (público para el curso)',
          materia: post.courseShortname,
          foro: post.forumName,
          enRespuestaA: { postId: post.postId, asunto: post.subject, autor: post.author },
          asunto: (args.subject ?? '').trim() || `Re: ${post.subject ?? ''}`.trim(),
          mensaje: args.message.trim(),
        },
        bind: { discussionId: post.discussionId, forumName: post.forumName },
        post,
      };
    },
    async execute(ctx, args, prepared) {
      const result = await replyToDiscussion(ctx.userId, {
        postId: args.postId,
        discussionId: prepared.post.discussionId,
        subject: prepared.preview.asunto,
        message: args.message,
        forumName: prepared.post.forumName,
        origin: 'mcp',
      });
      return { ok: Boolean(result.postId), portalResponse: writeResponse(result.writeId), detail: { postId: result.postId } };
    },
    async verify(ctx, args, prepared, executed) {
      const posts = await discussionPosts(prepared.post.discussionId);
      const found = posts.find((post) => post.postId === Number(executed.detail.postId));
      return { verified: Boolean(found), state: found ?? null, note: found ? 'El post aparece en la discusión.' : 'El post NO aparece al releer la discusión.' };
    },
  },

  pva_forum_new_discussion: {
    title: 'Abrir un tema en un foro de la PVA',
    schema: z.object({ forumId: z.number().int(), subject: z.string().min(1).max(255), message: z.string().min(1).max(20_000) }),
    prepare(ctx, args) {
      const forum = forumForWrite(ctx.userId, args.forumId);
      if (!forum) return { blockers: ['Ese foro no está en el aula sincronizada.'] };
      const blockers = [];
      if (forum.type === 'news') blockers.push('Es el foro de anuncios del profesor: ahí no se abren temas.');
      if (forum.canCreate !== 1) blockers.push('La PVA no te deja abrir temas en ese foro.');
      return {
        blockers,
        reversible: 'no',
        undo: 'Un tema publicado lo ve el curso entero y no se borra desde mikampus.',
        preview: {
          destino: 'PVA, foro (público para el curso)',
          materia: forum.courseShortname,
          foro: forum.name,
          asunto: args.subject.trim(),
          mensaje: args.message.trim(),
        },
        bind: { forumName: forum.name },
      };
    },
    async execute(ctx, args) {
      const result = await startDiscussion(ctx.userId, { forumId: args.forumId, subject: args.subject, message: args.message, origin: 'mcp' });
      return { ok: result.sent, portalResponse: clip(result.raw), detail: { discussionId: result.discussionId } };
    },
    async verify(ctx, args, prepared, executed) {
      if (!executed.detail.discussionId) return { verified: false, state: null, note: 'La PVA no devolvió id de discusión.' };
      const posts = await discussionPosts(executed.detail.discussionId);
      const first = posts.at(-1) ?? null;
      return { verified: posts.length > 0, state: first, note: posts.length ? 'El tema existe en el foro.' : 'El tema NO aparece al releer.' };
    },
  },

  pva_message_teacher: {
    title: 'Mensaje privado a un profesor por la PVA',
    schema: z.object({ courseId: z.number().int(), teacherUserId: z.number().int().optional(), message: z.string().min(1).max(4000) }),
    prepare(ctx, args) {
      const preview = previewMessage(ctx.userId, args);
      return {
        blockers: preview.blockers,
        reversible: 'no',
        undo: 'Un mensaje enviado le llega al profesor y no se recoge desde mikampus.',
        preview: {
          destino: 'PVA, mensajería privada',
          materia: preview.course?.shortname ?? null,
          para: preview.to ? { nombre: preview.to.name, pvaUserId: preview.to.userId, deDondeSale: 'autor de los anuncios del aula' } : null,
          mensaje: preview.message,
        },
        bind: { to: preview.to?.userId ?? null },
        to: preview.to,
      };
    },
    async execute(ctx, args, prepared) {
      const result = await sendTeacherMessage(ctx.userId, { ...args, clientMsgId: ctx.digest.slice(0, 32) });
      return { ok: result.sent, portalResponse: clip(result.raw), detail: { msgId: result.msgId, error: result.error } };
    },
    async verify(ctx, args, prepared, executed) {
      const messages = await conversationWith(ctx.userId, prepared.to.userId);
      const found = messages.find((message) => message.id === executed.detail.msgId);
      return { verified: Boolean(found), state: found ? { id: found.id, at: found.at } : null, note: found ? 'El mensaje aparece en la conversación.' : 'El mensaje NO aparece al releer la conversación.' };
    },
  },

  pva_mark_notifications_read: {
    title: 'Marcar avisos de la PVA como leídos',
    schema: z
      .object({ notificationIds: z.array(z.number().int()).max(100).optional(), allUnread: z.boolean().optional() })
      .refine((value) => Boolean(value.notificationIds?.length) !== Boolean(value.allUnread), {
        message: 'Pasa notificationIds o allUnread: true, uno de los dos',
      }),
    prepare(ctx, args) {
      const { items, missing } = notificationsForRead(ctx.userId, args.allUnread ? null : args.notificationIds);
      const blockers = [];
      if (missing.length) blockers.push(`Esos avisos no están en la base: ${missing.join(', ')}.`);
      const pending = items.filter((item) => !item.alreadyRead);
      if (!pending.length) blockers.push('No hay avisos sin leer que marcar.');
      return {
        blockers,
        reversible: 'no',
        undo: 'La PVA no tiene "marcar como no leído": dejan de verse en negrita también en la web.',
        // La lista completa viaja en el digest; el preview muestra las 25 más
        // nuevas, que es lo que se puede leer de un vistazo.
        preview: {
          destino: 'PVA, campanita',
          cantidad: pending.length,
          avisos: pending.slice(0, 25).map(({ notificationId, subject, createdAt }) => ({ notificationId, subject, createdAt })),
          yMas: Math.max(0, pending.length - 25),
        },
        bind: { ids: pending.map((item) => item.notificationId) },
        ids: pending.map((item) => item.notificationId),
      };
    },
    async execute(ctx, args, prepared) {
      const results = await markNotificationsRead(ctx.userId, prepared.ids);
      return { ok: results.every((entry) => entry.ok), portalResponse: clip(results), detail: { results } };
    },
    async verify(ctx, args, prepared) {
      const reads = await refetchNotificationReads(ctx.userId, prepared.ids);
      const unread = reads.filter((entry) => entry.read !== true);
      return { verified: unread.length === 0, state: reads, note: unread.length ? `${unread.length} siguen sin leer o no aparecieron al releer.` : 'Todos aparecen leídos.' };
    },
  },

  micampus_add_to_cart: {
    title: 'Mandar una sección al carrito de MiCampus',
    schema: z.object({
      term: z.string().min(1),
      career: z.string().min(1).default('GRDO'),
      courseNumber: z.string().min(1),
      classNbr: z.string().min(1),
      relatedClassNbr: z.string().optional(),
    }),
    prepare(ctx, args) {
      const section = sectionFromCatalog(args.term, args.classNbr);
      const related = args.relatedClassNbr ? sectionFromCatalog(args.term, args.relatedClassNbr) : null;
      return {
        blockers: mutationBlockers(),
        warnings: section ? [] : ['Esa sección no está en el catálogo local: el portal es el que decide si existe.'],
        reversible: 'yes',
        undo: 'Se quita con micampus_remove_from_cart. Mandar al carrito no te inscribe.',
        preview: {
          destino: 'MiCampus, carrito',
          ciclo: args.term,
          materia: section ? `${section.code} ${section.title}` : `${args.career} ${args.courseNumber}`,
          seccion: section ? { classNbr: args.classNbr, seccion: section.section, componente: section.component, profesor: section.instructor, cupo: section.seats } : { classNbr: args.classNbr },
          practica: related ? { classNbr: args.relatedClassNbr, seccion: related.section, componente: related.component } : args.relatedClassNbr ?? null,
          efecto: 'Agrega la sección al carrito. No inscribe ni cambia tu matrícula.',
        },
      };
    },
    async execute(ctx, args) {
      const result = await withPage(ctx.userId, (page) => addExactSectionToCart(page, { ...args, relatedClassNbr: args.relatedClassNbr ?? null }));
      const portalResponse = result.alreadyInCart ? 'ya estaba en el carrito' : result.autoPicked ? `agregada; el portal eligió la práctica ${result.autoPicked}` : 'agregada al carrito';
      return { ok: true, portalResponse, detail: result };
    },
    async verify(ctx, args) {
      const rows = await withPage(ctx.userId, (page) => syncCart(page, { userId: ctx.userId }));
      markSourceSynced(ctx.userId, 'cart');
      const found = rows.find((row) => row.classNbr === args.classNbr);
      return { verified: Boolean(found), state: found ?? null, note: found ? 'La sección está en el carrito del portal.' : 'La sección NO aparece en el carrito al releerlo.' };
    },
  },

  micampus_remove_from_cart: {
    title: 'Quitar una materia del carrito de MiCampus',
    schema: z
      .object({ classNbr: z.string().optional(), courseCode: z.string().optional() })
      .refine((value) => value.classNbr || value.courseCode, { message: 'Hace falta classNbr o courseCode' }),
    prepare(ctx, args) {
      const cart = readCart(ctx.userId);
      const row = cart.rows.find((entry) => (args.classNbr ? entry.classNbr === args.classNbr : entry.courseCode === args.courseCode?.toUpperCase()));
      return {
        blockers: [...mutationBlockers(), ...(row ? [] : ['Eso no está en el carrito local. Corre sync_now con cart si lo acabas de agregar.'])],
        reversible: 'yes',
        undo: 'Se vuelve a agregar con micampus_add_to_cart, si la sección sigue teniendo cupo.',
        preview: { destino: 'MiCampus, carrito', quitar: row ?? null, carritoLeidoHaceMin: minutesSince(cart.syncedAt), efecto: 'Saca la materia del carrito. No toca tu matrícula.' },
        bind: { row: row ? cartBinding([row]) : null },
      };
    },
    async execute(ctx, args) {
      requireScraperMutationSupport();
      const { removed, rows } = await withPage(ctx.userId, (page) => removeFromCart(page, { classNbr: args.classNbr ?? null, courseCode: args.courseCode ?? null }));
      saveCart(ctx.userId, rows);
      return { ok: true, portalResponse: `quitada del carrito: ${removed.courseCode ?? removed.classLabel}`, detail: { removed, rows } };
    },
    async verify(ctx, args, prepared, executed) {
      const still = executed.detail.rows.find((row) => (args.classNbr ? row.classNbr === args.classNbr : row.courseCode === args.courseCode?.toUpperCase()));
      return { verified: !still, state: cartBinding(executed.detail.rows), note: still ? 'Sigue en el carrito del portal.' : 'Ya no está en el carrito del portal.' };
    },
  },

  micampus_enroll: {
    title: 'Inscribir lo que está en el carrito de MiCampus',
    schema: z.object({}),
    prepare(ctx) {
      const cart = readCart(ctx.userId);
      const blockers = [...mutationBlockers()];
      if (!cart.rows.length) blockers.push('El carrito local está vacío. Corre sync_now con cart si no lo leíste hoy.');
      const age = minutesSince(cart.syncedAt);
      return {
        blockers,
        warnings: age == null || age > 30 ? [`El carrito se leyó hace ${age ?? '¿?'} minutos. Al ejecutar se vuelve a leer del portal y, si no coincide con este preview, no se inscribe nada.`] : [],
        reversible: 'no',
        undo: 'Inscribir cambia tu matrícula real en PeopleSoft. Deshacerlo es dar de baja, con sus plazos y efectos en el récord.',
        preview: {
          destino: 'MiCampus, inscripción',
          materias: cart.rows.map((row) => ({ materia: `${row.courseCode} ${row.title ?? ''}`.trim(), seccion: row.section, classNbr: row.classNbr, profesor: row.instructor, creditos: row.credits, estadoEnCarrito: row.status })),
          efecto: 'PeopleSoft intenta inscribir TODO el carrito. Lo que tenga cupo queda inscrito; lo lleno devuelve error sin efecto.',
          carritoLeidoHaceMin: age,
        },
        bind: { cart: cartBinding(cart.rows) },
      };
    },
    // Antes del clic se relee el carrito: si el portal ya no tiene lo mismo que
    // se mostró, el digest cambia y no se inscribe nada.
    async refresh(ctx) {
      const rows = await withPage(ctx.userId, (page) => syncCart(page, { userId: ctx.userId }));
      markSourceSynced(ctx.userId, 'cart');
      return rows;
    },
    async execute(ctx) {
      const result = await scheduler.runEnrollNow(ctx.userId, 'mcp: confirmado por el estudiante');
      return {
        ok: result.ok && result.results.length > 0 && result.results.every((row) => row.success),
        portalResponse: clip(result.ok ? result.results.map((row) => `${row.classLabel}: ${row.message}`) : result.reason),
        detail: result,
      };
    },
    async verify(ctx, args, prepared, executed) {
      const synced = await withPage(ctx.userId, (page) => syncSchedule(page, { userId: ctx.userId }));
      reconcileTerms();
      markSourceSynced(ctx.userId, 'mySchedule');
      const codes = readSchedule(ctx.userId, synced.term).courses.map((course) => course.code);
      const wanted = (executed.detail.results ?? []).filter((row) => row.success).map((row) => row.classLabel);
      // classLabel es "ICC321-101 (5227)": se compara por el código de materia.
      const missing = wanted.filter((label) => !codes.some((code) => label.replace(/\s+/g, '').startsWith(code.replace(/\s+/g, ''))));
      return {
        verified: executed.ok ? missing.length === 0 : null,
        state: { term: synced.term, inscritas: codes },
        note: missing.length
          ? `El portal dijo Success para ${missing.join(', ')} pero no aparecen en el horario releído.`
          : `Horario releído del portal: ${codes.length} materia(s) inscritas.`,
      };
    },
  },

  micampus_drop: {
    title: 'Dar de baja una materia en MiCampus',
    schema: z.object({ term: z.string().min(1), courseCode: z.string().min(1), classNbr: z.string().optional() }),
    prepare(ctx, args) {
      const code = args.courseCode.trim().toUpperCase();
      const schedule = readSchedule(ctx.userId, args.term);
      const course = schedule.courses.find((entry) => entry.code === code);
      const deadlines = readClassDropDeadlines(ctx.userId, args.term).filter((entry) => course?.sections.some((section) => section.classNbr === entry.classNbr));
      return {
        blockers: [...mutationBlockers(), ...(course ? [] : [`${code} no aparece inscrita en ${args.term} en el horario local.`])],
        reversible: 'no',
        undo: 'Te saca de la materia en PeopleSoft. Volver depende de que la sección siga con cupo y de los plazos del ciclo.',
        preview: {
          destino: 'MiCampus, baja',
          ciclo: args.term,
          materia: course ? `${course.code} ${course.title}` : code,
          secciones: course?.sections.map((section) => ({ classNbr: section.classNbr, seccion: section.section, componente: section.component })) ?? [],
          plazos: deadlines,
          efecto: 'Da de baja la materia completa (todas sus secciones). Según la fecha puede quedar una W en el récord: mira plazos.',
        },
        bind: { code, sections: course?.sections.map((section) => section.classNbr) ?? [] },
        code,
      };
    },
    async execute(ctx, args, prepared) {
      const result = await withPage(ctx.userId, (page) => dropClass(page, { term: args.term, courseCode: prepared.code, classNbr: args.classNbr ?? null }), { retry: false });
      if (result.ok) removeEnrollmentCourse(ctx.userId, args.term, prepared.code);
      return { ok: result.ok, portalResponse: result.message, detail: result };
    },
    async verify(ctx, args, prepared) {
      const label = termLabel(args.term);
      await withPage(ctx.userId, (page) => syncSchedule(page, { userId: ctx.userId, targetTerm: label }));
      const after = readSchedule(ctx.userId, args.term);
      const still = after.courses.some((course) => course.code === prepared.code);
      return { verified: !still, state: after.courses.map((course) => course.code), note: still ? 'La materia SIGUE en el horario del portal.' : 'La materia ya no está en el horario del portal.' };
    },
  },

  // Un agente no inscribe por su cuenta (AGENT_REFUSED abajo): el vigía solo
  // avisa. Inscribir es micampus_enroll, con su preview y el sí del estudiante.
  micampus_watch: {
    title: 'Vigilar cupo y avisar',
    schema: z
      .object({
        enabled: z.boolean(),
        scope: z.enum(['seats', 'groups', 'both']).default('both'),
      })
      .strict(),
    prepare(ctx, args) {
      const state = scheduler.getState(ctx.userId);
      return {
        blockers: [],
        reversible: 'yes',
        undo: 'Se apaga con enabled: false.',
        preview: {
          destino: 'mikampus, vigía de cupo',
          antes: state.watcher ? { status: state.watcher.status, scope: state.watcher.scope } : null,
          despues: args.enabled ? { scope: args.scope } : 'apagado',
          efecto: args.enabled ? 'Revisa el cupo y avisa. No inscribe nada.' : 'Apaga el vigía.',
        },
        bind: { antes: state.watcher?.status ?? null },
      };
    },
    async execute(ctx, args) {
      if (args.enabled) {
        scheduler.startWatcher(ctx.userId, { autoEnroll: false, appointmentAt: null, scope: args.scope });
      } else {
        scheduler.stopWatcher(ctx.userId);
      }
      return { ok: true, portalResponse: args.enabled ? 'vigía encendido' : 'vigía apagado', detail: {} };
    },
    async verify(ctx, args) {
      const watcher = scheduler.getState(ctx.userId).watcher;
      // Apagar borra la fila: sin watcher es apagado.
      const on = Boolean(watcher);
      return { verified: on === args.enabled, state: watcher, note: 'Estado del vigía leído del agente.' };
    },
  },

  pva_alerts: {
    title: 'Encender o apagar los avisos push del aula',
    schema: z.object({ enabled: z.boolean().optional(), kinds: z.record(z.enum(ALERT_KINDS), z.boolean()).optional() }),
    prepare(ctx, args) {
      const before = alertPrefs();
      const after = { enabled: args.enabled ?? before.enabled, kinds: { ...before.kinds, ...(args.kinds ?? {}) } };
      return {
        blockers: [],
        reversible: 'yes',
        undo: 'Se vuelve a cambiar con esta misma herramienta. No escribe en ningún portal.',
        preview: { destino: 'mikampus, avisos push al teléfono', antes: before, despues: after, efecto: 'Decide qué novedades del aula (tarea nueva, por vencer, nota, anuncio, material) te llegan por push.' },
        bind: { before },
      };
    },
    async execute(ctx, args) {
      const prefs = setAlertPrefs({ enabled: args.enabled, kinds: args.kinds });
      return { ok: true, portalResponse: 'preferencias guardadas', detail: { prefs } };
    },
    async verify() {
      return { verified: true, state: alertPrefs(), note: 'Preferencias leídas de la base local.' };
    },
  },
};

function mutationBlockers() {
  try {
    requireScraperMutationSupport();
    return [];
  } catch (err) {
    return [err.message];
  }
}

function writeResponse(writeId) {
  if (!writeId) return null;
  const row = db.prepare('SELECT status, errorcode, response FROM pva_write WHERE write_id = ?').get(writeId);
  return row ? `${row.status}${row.errorcode ? ` (${row.errorcode})` : ''}: ${row.response ?? ''}` : null;
}

export const ACTION_KINDS = Object.keys(ACTIONS);

// ── prepare y execute ──────────────────────────────────────────────────────

// Lo que un agente nunca pide por este carril, aunque llame directo con el
// token del agente: que mikampus inscriba solo, a una hora o al aparecer cupo.
// Inscribir lo confirma el estudiante, uno por uno, con micampus_enroll.
const AGENT_NO_AUTO_ENROLL =
  'Un agente no inscribe por su cuenta: ni a una hora programada ni al aparecer cupo. Prepara la inscripción con micampus_enroll y el estudiante la confirma.';
export const AGENT_REFUSED_KINDS = ['micampus_schedule_enroll'];
const AGENT_REFUSED_INPUTS = { micampus_watch: ['autoEnroll', 'appointmentAt'] };

function refuseForAgents(kind, args) {
  if (AGENT_REFUSED_KINDS.includes(kind)) throw laneError(AGENT_NO_AUTO_ENROLL, 403);
  const refused = own(AGENT_REFUSED_INPUTS, kind) ?? [];
  if (args && typeof args === 'object' && refused.some((key) => Object.hasOwn(args, key))) {
    throw laneError(AGENT_NO_AUTO_ENROLL, 403);
  }
}

function actionOf(kind, args) {
  refuseForAgents(kind, args);
  const action = own(ACTIONS, kind);
  if (!action) throw laneError(`Acción desconocida: ${kind}`, 404);
  return action;
}

function parseArgs(kind, args) {
  const action = actionOf(kind, args);
  const parsed = action.schema.safeParse(args ?? {});
  if (!parsed.success) throw laneError(`Argumentos inválidos: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(raíz)'} ${issue.message}`).join('; ')}`);
  return { action, args: parsed.data };
}

// Lo que entra al digest: los argumentos (con los archivos reducidos a su
// hash, que es lo que importa y no su transporte) más lo que la acción ata.
function digestOf(kind, args, prepared) {
  const normalized = { ...args };
  if (normalized.files) normalized.files = (prepared.files ?? []).map((file) => ({ name: file.name, sha256: file.sha256 }));
  return sha256(stableStringify({ kind, args: normalized, bind: prepared.bind ?? null }));
}

async function prepareFor(ctx, kind, args, { refresh = false } = {}) {
  const parsed = parseArgs(kind, args);
  if (refresh && parsed.action.refresh) await parsed.action.refresh(ctx, parsed.args);
  const prepared = await parsed.action.prepare(ctx, parsed.args);
  return { ...parsed, prepared, digest: digestOf(kind, parsed.args, prepared) };
}

export async function prepareAction(ctx, kind, args) {
  const { action, prepared, digest } = await prepareFor(ctx, kind, args);
  const base = {
    kind,
    title: action.title,
    preview: prepared.preview ?? null,
    warnings: prepared.warnings ?? [],
    blockers: prepared.blockers ?? [],
    reversible: prepared.reversible === 'yes',
    reversibility: REVERSIBLE[prepared.reversible] ?? REVERSIBLE.no,
    undo: prepared.undo ?? null,
    digest,
  };
  if (base.blockers.length) return { ...base, ready: false, confirmToken: null, expiresAt: null };
  return { ...base, ready: true, ...issueToken(kind, digest) };
}

export async function executeAction(ctx, kind, args, confirmToken) {
  if (!confirmToken) throw laneError('Falta el confirmToken: primero va el preview (dryRun) y el sí explícito del estudiante.', 400);
  // refresh: lo que depende del portal (el carrito) se relee antes de comparar.
  const { action, args: parsed, prepared, digest } = await prepareFor(ctx, kind, args, { refresh: true });
  consumeToken(confirmToken, kind, digest);
  if (prepared.blockers?.length) {
    logAction({ userId: ctx.userId, action: `mcp:${kind}`, detail: 'rechazada antes de salir', response: prepared.blockers.join(' '), ok: false });
    throw laneError(prepared.blockers.join(' '), 409, { blockers: prepared.blockers });
  }

  // What cannot be recorded does not go out (docs/permisos-de-agentes.md).
  try {
    assertRecordable(ctx.userId, writeRow(ctx, kind, null));
  } catch {
    throw laneError('No pude anotar esta acción en el registro de agentes, así que no la mandé. Pide un preview nuevo en un momento.', 503);
  }

  const detail = summaryLine(kind, prepared.preview);
  const execCtx = { ...ctx, digest };
  let executed;
  try {
    executed = await action.execute(execCtx, parsed, prepared);
  } catch (err) {
    // ok null: puede que la escritura haya salido y la respuesta no llegara.
    logAction({ userId: ctx.userId, action: `mcp:${kind}`, detail, response: clip(err.message), ok: err.code === 'MIKAMPUS_CONSENT_GATE' ? false : null });
    noteWrite(ctx, kind, err.code === 'MIKAMPUS_CONSENT_GATE' ? false : null);
    throw laneError(err.message, err.status ?? 502, { code: err.code ?? null });
  }
  logAction({ userId: ctx.userId, action: `mcp:${kind}`, detail, response: clip(executed.portalResponse), ok: executed.ok });
  noteWrite(ctx, kind, executed.ok);

  let verification;
  try {
    verification = await action.verify(execCtx, parsed, prepared, executed);
  } catch (err) {
    verification = { verified: null, state: null, note: `No se pudo releer el portal: ${err.message}` };
  }
  logAction({
    userId: ctx.userId,
    action: `mcp:${kind}:verificación`,
    detail,
    response: clip(verification.note),
    ok: verification.verified,
  });
  return {
    kind,
    executed: executed.ok,
    portalResponse: executed.portalResponse,
    verified: verification.verified,
    verification: verification.note,
    state: verification.state ?? null,
    preview: prepared.preview,
  };
}

function summaryLine(kind, preview) {
  if (!preview) return kind;
  const parts = [preview.destino, preview.materia, preview.tarea, preview.foro, preview.para?.nombre, preview.modo].filter(Boolean);
  return parts.join(' | ').slice(0, 500);
}

// ── sync_now ───────────────────────────────────────────────────────────────

export const SYNC_KEYS = SOURCES.map((source) => source.key);

/** Fuerza un sync de las fuentes pedidas (y sus dependencias), con la sesión del agente. */
export async function syncNow(ctx, { datasets = [], catalog = [] } = {}) {
  const unknown = datasets.filter((key) => !SYNC_KEYS.includes(key));
  if (unknown.length) throw laneError(`Fuentes desconocidas: ${unknown.join(', ')}. Válidas: ${SYNC_KEYS.join(', ')}, más catalog.`);
  const out = { sources: [], catalog: [], joinedRunning: false };
  if (datasets.length) {
    // Un sync que ya corre no se duplica: se espera ese y se dice.
    out.joinedRunning = Boolean(pendingSync(ctx.userId));
    const results = await runSync(ctx.userId, { force: true, keys: datasets });
    out.sources = results.map(({ key, label, status, syncedAt, reason, error, detail }) => ({ key, label, status, syncedAt, reason: reason ?? error ?? null, detail: detail ?? null }));
  }
  for (const entry of catalog) {
    const courseCode = entry.courseCode.trim().toUpperCase();
    try {
      const { saved } = await withPage(ctx.userId, (page) => syncCatalogCourse(page, { term: entry.term, career: entry.career ?? 'GRDO', courseCode }));
      const course = readCatalog(entry.term).courses.find((item) => item.code === courseCode) ?? null;
      out.catalog.push({ term: entry.term, courseCode, status: 'updated', saved, sections: course?.sections.length ?? 0 });
    } catch (err) {
      out.catalog.push({ term: entry.term, courseCode, status: 'error', reason: err.message });
    }
  }
  return out;
}

// ── El router ──────────────────────────────────────────────────────────────

const syncSchema = z.object({
  datasets: z.array(z.string()).default([]),
  catalog: z.array(z.object({ term: z.string().min(1), courseCode: z.string().min(1), career: z.string().optional() })).max(10).default([]),
});

// Solo loopback, sin Origin (un browser siempre lo manda en un POST, así que
// una página no puede usar esto de puente) y con el token del agente. No usa
// la cookie de sesión de la web: quien llama es el proceso MCP del mismo
// usuario, que ya puede leer ese token del directorio de runtime.
export function laneGuard(req, res, next) {
  const host = String(req.headers.host ?? '').toLowerCase();
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return res.status(421).json({ error: 'el carril de escritura solo acepta loopback' });
  if (req.headers.origin) return res.status(403).json({ error: 'el carril de escritura no acepta peticiones de un navegador' });
  if (!agentHealthAuthorized(req)) return res.status(401).json({ error: 'token del agente inválido' });
  if (!hasCredential()) return res.status(401).json({ error: 'No hay credencial guardada en mikampus: inicia sesión en la app.' });
  req.lane = { userId: LOCAL_USER_ID };
  next();
}

function reply(res, run) {
  Promise.resolve()
    .then(run)
    .then((body) => res.json(body))
    .catch((err) => res.status(err.status ?? 500).json({ error: err.message, blockers: err.blockers ?? null, code: err.code ?? null }));
}

export function createWriteLaneRouter() {
  const router = express.Router();
  // Los archivos viajan en base64 dentro del JSON: el tope es el de una
  // entrega, no el del resto de la API.
  router.use(express.json({ limit: '40mb' }));
  router.use(laneGuard);

  router.get('/acciones', (req, res) => {
    res.json({ actions: ACTION_KINDS.map((kind) => ({ kind, title: ACTIONS[kind].title })), syncKeys: SYNC_KEYS, tokenTtlMs: TOKEN_TTL_MS, uploadRoot: uploadRoot() });
  });

  router.post('/sync', (req, res) => {
    const parsed = syncSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    reply(res, () => {
      assertGranted(req, 'sync_now', parsed.data);
      return syncNow(req.lane, parsed.data);
    });
  });

  router.post('/prepare', (req, res) =>
    reply(res, () => {
      const kind = String(req.body?.kind ?? '');
      actionOf(kind, req.body?.args);
      assertGranted(req, kind);
      return prepareAction(req.lane, kind, req.body?.args);
    })
  );

  router.post('/execute', (req, res) =>
    reply(res, () => {
      const kind = String(req.body?.kind ?? '');
      actionOf(kind, req.body?.args);
      assertGranted(req, kind);
      return executeAction(req.lane, kind, req.body?.args, req.body?.confirmToken);
    })
  );

  // Lectura en vivo, sin efecto: las discusiones de un foro para saber a qué
  // postId responder.
  router.post('/foro/discusiones', (req, res) => {
    const forumId = Number(req.body?.forumId);
    reply(res, async () => {
      assertGranted(req, 'get_pva_discussions');
      const data = await listDiscussions(req.lane.userId, forumId);
      if (!data) throw laneError('Ese foro no está en el aula sincronizada', 404);
      return data;
    });
  });

  router.use((req, res) => res.status(404).json({ error: 'no existe en el carril de escritura' }));
  return router;
}

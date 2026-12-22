import { db } from '../db.js';
import { callPva } from './session.js';
import { readIdentity } from './identity.js';
import { int, nowSeconds, text } from './shape.js';

// La mensajería privada de la PVA y el estado leído de sus avisos.
//
// Las dos cosas escriben en la plataforma, así que viven aparte del sync igual
// que writes.js: ningún módulo del sync importa este archivo
// (scripts/test-mcp-write.mjs lo verifica sobre el grafo de imports). Su
// recibo es el action_log, que es lo que lee get_activity: pva_write tiene un
// CHECK de tipos que no los incluye y cambiarlo pide reconstruir la tabla.
//
// A quién se le puede escribir: la PVA tiene `messagingallusers = 0`, así que
// solo a contactos y a gente de un curso compartido (MAPA §"Muertas por
// configuración"). Y no deja listar participantes: el id del profesor sale de
// quién publicó en el foro de anuncios de su aula, que en la PVA solo puede
// ser el docente.

const FORMAT_PLAIN = 2;
const MAX_MESSAGE = 4000;

function moodleUserId(userId) {
  const identity = readIdentity(userId);
  if (!identity?.moodleUserId) throw new Error('No sé tu id de la PVA: corre un sync de la PVA primero.');
  return identity.moodleUserId;
}

/** Quién publica en el foro de anuncios de un aula: el o los docentes. */
export function courseTeachers(userId, courseId) {
  return db
    .prepare(
      `SELECT p.author_id AS userId, p.author AS name, COUNT(*) AS posts, MAX(p.created_at) AS lastPostAt
       FROM pva_forum_post p JOIN pva_forum f ON f.forum_id = p.forum_id AND f.user_id = p.user_id
       WHERE p.user_id = ? AND f.course_id = ? AND f.type = 'news' AND p.author_id IS NOT NULL AND p.is_mine = 0
       GROUP BY p.author_id ORDER BY posts DESC`
    )
    .all(userId, courseId)
    .map((row) => ({ userId: row.userId, name: row.name, posts: row.posts, source: 'pva_anuncios' }));
}

export function courseForMessage(userId, courseId) {
  return (
    db
      .prepare('SELECT course_id AS courseId, shortname, fullname FROM pva_course WHERE user_id = ? AND course_id = ?')
      .get(userId, courseId) ?? null
  );
}

/**
 * Qué viajaría. El destinatario tiene que ser uno de los docentes que se ven
 * en los anuncios de esa aula: un id cualquiera no se acepta, porque un
 * mensaje privado a la persona equivocada no se puede recoger.
 */
export function previewMessage(userId, { courseId, teacherUserId = null, message }) {
  const course = courseForMessage(userId, courseId);
  const teachers = course ? courseTeachers(userId, courseId) : [];
  const blockers = [];
  const cuerpo = String(message ?? '').trim();
  if (!course) blockers.push('Esa aula no está en la PVA sincronizada.');
  let to = null;
  if (course && teachers.length === 0) {
    blockers.push('No sé quién es el docente de esa aula: no hay anuncios suyos guardados. Corre un sync de foros.');
  } else if (teacherUserId != null) {
    to = teachers.find((teacher) => teacher.userId === teacherUserId) ?? null;
    if (!to) blockers.push(`El usuario ${teacherUserId} no es un docente visto en los anuncios de esa aula.`);
  } else if (teachers.length === 1) {
    to = teachers[0];
  } else if (teachers.length > 1) {
    blockers.push(
      `Esa aula tiene ${teachers.length} personas publicando anuncios: elige teacherUserId entre ${teachers
        .map((teacher) => `${teacher.name} (${teacher.userId})`)
        .join(', ')}.`
    );
  }
  if (!cuerpo) blockers.push('Un mensaje vacío no se manda.');
  if (cuerpo.length > MAX_MESSAGE) blockers.push(`El mensaje tiene ${cuerpo.length} caracteres; el tope es ${MAX_MESSAGE}.`);
  return { course, to, teachers, message: cuerpo, blockers };
}

/** Manda el mensaje. Una vez enviado, la persona lo ve: no se recoge desde acá. */
export async function sendTeacherMessage(userId, { courseId, teacherUserId = null, message, clientMsgId, fetchImpl }) {
  const preview = previewMessage(userId, { courseId, teacherUserId, message });
  if (preview.blockers.length) throw new Error(preview.blockers.join(' '));
  const response = await callPva(
    'core_message_send_instant_messages',
    { messages: [{ touserid: preview.to.userId, text: preview.message, textformat: FORMAT_PLAIN, clientmsgid: clientMsgId }] },
    { fetchImpl, once: true }
  );
  const first = Array.isArray(response) ? response[0] : null;
  const msgId = int(first?.msgid, -1);
  return {
    preview,
    sent: msgId > 0,
    msgId: msgId > 0 ? msgId : null,
    error: first?.errormessage ? text(first.errormessage) : null,
    raw: response,
  };
}

/** Relee la conversación para ver si el mensaje está. */
export async function conversationWith(userId, otherUserId, { fetchImpl } = {}) {
  // Sin mensajes previos la PVA no tiene conversación y lo dice con un error
  // (visto en la instancia real): eso es "vacía", no una falla.
  const payload = await callPva('core_message_get_conversation_between_users', conversationArgs(userId, otherUserId), {
    fetchImpl,
  }).catch((err) => {
    if (err?.errorcode === 'errorconversationdoesnotexist') return { messages: [] };
    throw err;
  });
  const rows = Array.isArray(payload?.messages) ? payload.messages : [];
  return rows.map((row) => ({ id: int(row.id, 0), fromUserId: int(row.useridfrom, 0), text: text(row.text), at: int(row.timecreated, 0) }));
}

function conversationArgs(userId, otherUserId) {
  return {
    userid: moodleUserId(userId),
    otheruserid: otherUserId,
    includecontactrequests: 0,
    includeprivacyinfo: 0,
    memberlimit: 0,
    memberoffset: 0,
    messagelimit: 10,
    messageoffset: 0,
    newestmessagesfirst: 1,
  };
}

// ── Avisos (la campanita) ──────────────────────────────────────────────────

/** Los avisos que la base tiene sin leer, o los pedidos si existen. */
export function notificationsForRead(userId, ids = null) {
  const rows = db
    .prepare(
      `SELECT notification_id AS notificationId, subject, component, eventtype, course_id AS courseId,
              created_at AS createdAt, read_remote AS readRemote
       FROM pva_notification WHERE user_id = ? AND deleted_remote = 0 ORDER BY created_at DESC`
    )
    .all(userId);
  const wanted = ids ? new Set(ids) : null;
  const picked = rows.filter((row) => (wanted ? wanted.has(row.notificationId) : row.readRemote === 0));
  const missing = wanted ? [...wanted].filter((id) => !rows.some((row) => row.notificationId === id)) : [];
  return {
    items: picked.map((row) => ({
      notificationId: row.notificationId,
      subject: row.subject,
      component: row.component,
      eventtype: row.eventtype,
      courseId: row.courseId,
      createdAt: new Date(row.createdAt * 1000).toISOString(),
      alreadyRead: row.readRemote === 1,
    })),
    missing,
  };
}

/**
 * Marca avisos como leídos en la PVA, uno por uno. Es estado compartido con el
 * portal web: lo leído acá deja de verse en negrita allá.
 */
export async function markNotificationsRead(userId, ids, { fetchImpl, now = Date.now() } = {}) {
  const results = [];
  for (const id of ids) {
    try {
      const response = await callPva(
        'core_message_mark_notification_read',
        { notificationid: id, timeread: nowSeconds(now) },
        { fetchImpl, once: true }
      );
      results.push({ notificationId: id, ok: int(response?.notificationid, 0) === id, raw: response });
    } catch (err) {
      results.push({ notificationId: id, ok: false, error: err.message });
    }
  }
  return results;
}

/** Relee la campanita para confirmar qué quedó leído, y lo asienta en la base. */
export async function refetchNotificationReads(userId, ids, { fetchImpl } = {}) {
  const payload = await callPva(
    'message_popup_get_popup_notifications',
    { useridto: moodleUserId(userId), newestfirst: 1, limit: 100, offset: 0 },
    { fetchImpl }
  );
  const rows = Array.isArray(payload?.notifications) ? payload.notifications : [];
  const byId = new Map(rows.map((row) => [int(row.id, 0), row]));
  const update = db.prepare('UPDATE pva_notification SET read_remote = 1, read_at_remote = ? WHERE user_id = ? AND notification_id = ?');
  return ids.map((id) => {
    const row = byId.get(id);
    const read = row ? row.read === true || int(row.timeread, 0) > 0 : null;
    if (read) update.run(int(row.timeread, 0) || null, userId, id);
    return { notificationId: id, read };
  });
}

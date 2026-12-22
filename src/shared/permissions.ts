// What an AI agent may do, decided by area and by the student. Pure: no
// database, no clock of its own.
//
// An area is a kind of data an agent reads (schedule, tasks and grades...) or a
// kind of change it makes (PVA writes, MiCampus writes...). A grant belongs to
// one connection and one area:
//
//   laptop     the MCP over stdio (src/mcp/stdio.js), a client on this machine.
//   connector  the MCP over HTTP (src/mcp/http.js), the claude.ai connector.
//
// Reading does not expire. Writing expires WRITE_GRANT_TTL_MS after it was
// granted. Anything this module cannot read with certainty is a no: a missing
// row, an unknown area, a write grant with no expiry, a date that is not a
// number. A grant is a condition on top of the tokens, the preview and the
// confirmToken, never a replacement for them.

import { DAY, HOUR, MINUTE, localDayKey } from './panel/time.ts';

export const CONNECTIONS = ['laptop', 'connector'] as const;
export type Connection = (typeof CONNECTIONS)[number];

export const CONNECTION_LABELS: Record<Connection, string> = {
  laptop: 'en esta laptop',
  connector: 'por el conector',
};

export type AreaKind = 'read' | 'write';

export type Area = {
  key: string;
  kind: AreaKind;
  // What the student reads in Ajustes, Agentes de IA.
  label: string;
};

export const AREAS = [
  { key: 'schedule', kind: 'read', label: 'Horario y clases' },
  { key: 'tasks_grades', kind: 'read', label: 'Tareas y notas' },
  { key: 'mail_teams', kind: 'read', label: 'Correo y Teams' },
  { key: 'curriculum_enrollment', kind: 'read', label: 'Pénsum e inscripción' },
  { key: 'payments', kind: 'read', label: 'Pagos' },
  { key: 'mail_drafts', kind: 'write', label: 'Borradores de correo a tus profesores' },
  { key: 'calendar_reminders', kind: 'write', label: 'Recordatorios en tu calendario' },
  { key: 'panel_cards', kind: 'write', label: 'Tus tarjetas de Hoy' },
  { key: 'pva_write', kind: 'write', label: 'Escribir en la PVA' },
  { key: 'micampus_write', kind: 'write', label: 'Escribir en MiCampus' },
] as const satisfies readonly Area[];

export type AreaKey = (typeof AREAS)[number]['key'];

export const AREA_KEYS: readonly AreaKey[] = AREAS.map((area) => area.key);

// The only way to look a name up in the maps below. A name can come from an
// agent, and `__proto__` or `constructor` on a plain object finds something.
export function own<T>(map: Record<string, T>, key: unknown): T | undefined {
  return typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : undefined;
}

export const WRITE_GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// What the first run after the update starts with: what worked before keeps
// working. Every reading area that exists today, for both connections, except
// payments. No writing area: those the student turns on one by one, even on a
// connection that already holds the write token.
export const DEFAULT_GRANTED_AREAS: readonly AreaKey[] = ['schedule', 'tasks_grades', 'mail_teams', 'curriculum_enrollment'];

export function isConnection(value: unknown): value is Connection {
  return typeof value === 'string' && (CONNECTIONS as readonly string[]).includes(value);
}

export function isAreaKey(value: unknown): value is AreaKey {
  return typeof value === 'string' && (AREA_KEYS as readonly string[]).includes(value);
}

export function areaOf(key: AreaKey): Area {
  const found = AREAS.find((area) => area.key === key);
  if (!found) throw new Error(`Área desconocida: ${key}`);
  return found;
}

// ── Which area each MCP tool belongs to ─────────────────────────────────────
// Every registered tool appears here exactly once (scripts/test-permissions.mjs
// walks the registered tools and fails on one without an area). A tool whose
// call can touch another area says so in the two maps below; the gate then
// checks every area the call needs.

export const TOOL_AREAS: Record<string, AreaKey> = {
  // Reading lane (src/mcp/tools.js).
  get_overview: 'curriculum_enrollment',
  get_cycle: 'curriculum_enrollment',
  get_schedule: 'schedule',
  get_academics: 'tasks_grades',
  get_degree_progress: 'curriculum_enrollment',
  find_courses: 'curriculum_enrollment',
  suggest_load: 'curriculum_enrollment',
  get_blockers: 'curriculum_enrollment',
  get_upcoming: 'schedule',
  get_pva_courses: 'tasks_grades',
  get_pending: 'tasks_grades',
  get_pva_news: 'tasks_grades',
  get_pva_due: 'tasks_grades',
  get_pva_assignment: 'tasks_grades',
  get_pva_grades: 'tasks_grades',
  get_pva_announcements: 'tasks_grades',
  get_pva_forum: 'tasks_grades',
  get_pva_section: 'tasks_grades',
  search_pva_files: 'tasks_grades',
  get_pva_file: 'tasks_grades',
  get_activity: 'curriculum_enrollment',
  // Write lane (src/mcp/write.js). sync_now also needs the area of every
  // source it refreshes (SYNC_SOURCE_AREAS).
  sync_now: 'schedule',
  get_pva_discussions: 'tasks_grades',
  pva_save_submission: 'pva_write',
  pva_submit_for_grading: 'pva_write',
  pva_forum_reply: 'pva_write',
  pva_forum_new_discussion: 'pva_write',
  pva_message_teacher: 'pva_write',
  pva_mark_notifications_read: 'pva_write',
  micampus_add_to_cart: 'micampus_write',
  micampus_remove_from_cart: 'micampus_write',
  micampus_enroll: 'micampus_write',
  micampus_drop: 'micampus_write',
  micampus_watch: 'micampus_write',
  // Which PVA news reach the phone: a reminder setting of mikampus, not a
  // write to any portal.
  pva_alerts: 'calendar_reminders',
  // The old action lane (src/mcp/actions.js). propose, confirm and cancel take
  // the area of the ticket's kind (ACTION_KIND_AREAS) instead of this one.
  propose_action: 'micampus_write',
  confirm_action: 'micampus_write',
  cancel_action: 'micampus_write',
  list_pending_actions: 'micampus_write',
};

// The reading area of every sync source (src/syncOrchestrator.js). A source
// missing here is refused, so a new source is closed until it has its row.
export const SYNC_SOURCE_AREAS: Record<string, AreaKey> = {
  terms: 'schedule',
  mySchedule: 'schedule',
  academicCalendar: 'schedule',
  enrollmentWindows: 'curriculum_enrollment',
  cart: 'curriculum_enrollment',
  advisement: 'curriculum_enrollment',
  holds: 'curriculum_enrollment',
  account: 'payments',
  evaluations: 'curriculum_enrollment',
  grades: 'tasks_grades',
  pvaIdentity: 'tasks_grades',
  pvaConfig: 'tasks_grades',
  pvaCourses: 'tasks_grades',
  pvaCalendar: 'tasks_grades',
  pvaGrades: 'tasks_grades',
  pvaAssignments: 'tasks_grades',
  pvaSubmissions: 'tasks_grades',
  pvaContents: 'tasks_grades',
  pvaFiles: 'tasks_grades',
  pvaForums: 'tasks_grades',
  pvaNotifications: 'tasks_grades',
  pvaAlerts: 'tasks_grades',
};

// The catalog that sync_now can refresh course by course.
export const CATALOG_AREA: AreaKey = 'curriculum_enrollment';

// The area of each kind of the old action lane (src/shared/mcp.ts ACTION_KINDS).
export const ACTION_KIND_AREAS: Record<string, AreaKey> = {
  sync: 'micampus_write',
  add_to_cart: 'micampus_write',
  enroll_from_cart: 'micampus_write',
  drop_class: 'micampus_write',
  pva_save_submission: 'pva_write',
  pva_submit_for_grading: 'pva_write',
  pva_forum_reply: 'pva_write',
};

// Kinds of sync_log that are not sources of the orchestrator.
const SYNC_LOG_AREAS: Record<string, AreaKey> = {
  catalog: CATALOG_AREA,
  subjects: CATALOG_AREA,
  titles: CATALOG_AREA,
  watcher: 'curriculum_enrollment',
  enrollmentDeadlines: 'curriculum_enrollment',
};

// What the app itself writes in action_log, with no agent.
const APP_ACTION_AREAS: Record<string, AreaKey> = {
  enroll: 'micampus_write',
  drop: 'micampus_write',
  'add-to-cart': 'micampus_write',
  'remove-from-cart': 'micampus_write',
};

/** The area of one kind of sync_log. Null when unknown: nobody reads that row. */
export function areaOfSyncKind(kind: string): AreaKey | null {
  return own(SYNC_SOURCE_AREAS, kind) ?? own(SYNC_LOG_AREAS, kind) ?? null;
}

/** The area of one row of action_log, by its action name. Null when unknown. */
export function areaOfLoggedAction(action: string): AreaKey | null {
  const name = action.replace(/^mcp:/, '').replace(/:verificación$/, '');
  return own(ACTION_KIND_AREAS, name) ?? own(TOOL_AREAS, name) ?? own(APP_ACTION_AREAS, name) ?? null;
}

export function toolsOfArea(key: AreaKey): string[] {
  return Object.entries(TOOL_AREAS)
    .filter(([, area]) => area === key)
    .map(([tool]) => tool)
    .sort();
}

// The tools of the action lane, which only the laptop has (src/mcp/actions.js).
// Every other writing tool is of the write lane, which only the connector has
// (src/mcp/write.js).
const ACTION_LANE_TOOLS: readonly string[] = ['propose_action', 'confirm_action', 'cancel_action', 'list_pending_actions'];

/**
 * Whether granting this area to this connection changes anything today. Ajustes
 * offers no switch that does nothing: an area no tool needs yet, or whose tools
 * the connection does not have. A reading area also acts through the sources it
 * covers (payments has no tool, and decides the text of the holds).
 */
export function areaActsOn(key: AreaKey, connection: Connection): boolean {
  if (areaOf(key).kind === 'read') return Object.values(TOOL_AREAS).includes(key) || Object.values(SYNC_SOURCE_AREAS).includes(key);
  if (connection === 'laptop') return Object.values(ACTION_KIND_AREAS).includes(key);
  return Object.entries(TOOL_AREAS).some(([tool, area]) => area === key && !ACTION_LANE_TOOLS.includes(tool));
}

// ── Grants ──────────────────────────────────────────────────────────────────

// A row of agent_grant, as SQLite hands it over. Times in ms.
export type GrantRow = {
  connection: unknown;
  area: unknown;
  granted_at: unknown;
  expires_at: unknown;
};

export type GrantVerdict =
  | { granted: true; expiresAt: number | null }
  | { granted: false; reason: 'missing' | 'expired' | 'unreadable'; expiredAt: number | null };

export function expiryFor(key: AreaKey, grantedAt: number): number | null {
  return areaOf(key).kind === 'write' ? grantedAt + WRITE_GRANT_TTL_MS : null;
}

// The one rule. Fails closed on everything it does not recognize.
export function judgeGrant(row: GrantRow | null | undefined, key: AreaKey, connection: Connection, now: number): GrantVerdict {
  if (!row) return { granted: false, reason: 'missing', expiredAt: null };
  if (row.area !== key || row.connection !== connection) return { granted: false, reason: 'unreadable', expiredAt: null };
  const grantedAt = row.granted_at;
  if (typeof grantedAt !== 'number' || !Number.isFinite(grantedAt) || grantedAt > now) {
    return { granted: false, reason: 'unreadable', expiredAt: null };
  }
  const area = areaOf(key);
  const expiresAt = row.expires_at;
  if (area.kind === 'read') {
    if (expiresAt !== null) return { granted: false, reason: 'unreadable', expiredAt: null };
    return { granted: true, expiresAt: null };
  }
  // A write grant always carries its expiry, and never more than the TTL.
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt - grantedAt > WRITE_GRANT_TTL_MS) {
    return { granted: false, reason: 'unreadable', expiredAt: null };
  }
  if (expiresAt <= now) return { granted: false, reason: 'expired', expiredAt: expiresAt };
  return { granted: true, expiresAt };
}

// ── One call ────────────────────────────────────────────────────────────────

// Which connection is calling. The MCP sends it to the write lane of the agent
// (src/writeLane.js), which judges the call again on its own.
export const CONNECTION_HEADER = 'x-mikampus-connection';

// Why a call did not run.
//   missing      the student never granted the area, or took it back.
//   expired      a writing grant passed its 7 days.
//   unreadable   there is a grant and it makes no sense.
//   unavailable  the grants cannot be read: this database is not updated yet.
//   no_area      the tool, source or ticket kind has no area.
//   no_connection  the caller does not say which connection it is.
//   not_recorded   a writing tool whose call could not be recorded.
export type RefusalReason = 'missing' | 'expired' | 'unreadable' | 'unavailable' | 'no_area' | 'no_connection' | 'not_recorded';

export const NOT_RECORDED =
  'No se pudo anotar esta llamada en el registro de lo que hacen los agentes, y mikampus no deja que un agente escriba sin dejar constancia. No se ejecutó nada. Vuelve a intentarlo; si sigue igual, abre mikampus una vez en esta computadora.';

// The tool error an agent gets when a call is refused. Spanish, names the area
// and says who grants it and where.
export function refusalMessage(key: string, connection: Connection, reason: Exclude<RefusalReason, 'no_connection' | 'not_recorded'>): string {
  if (reason === 'no_area') {
    return `Esta herramienta no tiene un área de permisos (${key}), así que no se ejecutó. Ningún agente puede usarla hasta que mikampus le asigne una.`;
  }
  if (reason === 'unavailable') {
    return 'mikampus todavía no ha terminado de actualizarse, así que no puede leer los permisos y no se ejecutó nada. Abre mikampus una vez en esta computadora y vuelve a intentarlo.';
  }
  const label = isAreaKey(key) ? areaOf(key).label : key;
  const what = {
    missing: `Este agente no tiene permiso para “${label}” (${key}).`,
    expired: `El permiso de este agente para “${label}” (${key}) venció.`,
    unreadable: `El permiso guardado de este agente para “${label}” (${key}) no se puede leer, así que hay que darlo de nuevo.`,
  }[reason];
  return `${what} No se ejecutó nada. Solo el estudiante lo da, en Ajustes, Agentes de IA, o con \`mikampus permisos dar ${connection} ${key}\`.`;
}

const NO_CONNECTION = 'Esta conexión de mikampus no dice si es la de la laptop o la del conector, así que no se ejecutó nada.';

// A call whose arguments cannot be placed in an area, with the reason to give.
class UnplacedCall extends Error {}

type CallArgs = { datasets?: unknown; catalog?: unknown; payload?: { kind?: unknown } | null; ticketId?: unknown };
export type CallLookups = { ticketKind?: (ticketId: unknown) => string | null };

/**
 * The areas one call needs. Its tool's area, plus what its arguments reach:
 * the sources sync_now refreshes, the ticket kind of the action lane. Returns
 * null when the call cannot be placed in an area, which decideCall refuses.
 */
export function areasForCall(name: string, args: CallArgs = {}, { ticketKind = () => null }: CallLookups = {}): AreaKey[] | null {
  const home = own(TOOL_AREAS, name);
  if (!home) return null;
  if (name === 'sync_now') {
    const areas = new Set<AreaKey>([home]);
    for (const key of Array.isArray(args.datasets) ? args.datasets : []) {
      const area = own(SYNC_SOURCE_AREAS, key);
      if (!area) {
        throw new UnplacedCall(
          `La fuente ${String(key)} no existe o no tiene un área de permisos, así que no se ejecutó nada. Las que hay: ${Object.keys(SYNC_SOURCE_AREAS).join(', ')}.`
        );
      }
      areas.add(area);
    }
    if (Array.isArray(args.catalog) && args.catalog.length) areas.add(CATALOG_AREA);
    return [...areas];
  }
  if (name === 'propose_action') {
    const area = own(ACTION_KIND_AREAS, args.payload?.kind);
    return area ? [area] : null;
  }
  if (name === 'confirm_action' || name === 'cancel_action') {
    const kind = ticketKind(args.ticketId);
    // A ticket that does not exist is not this gate's to judge: the lane
    // answers it. Without a kind, the tool's own area decides.
    if (kind == null) return [home];
    const area = own(ACTION_KIND_AREAS, kind);
    return area ? [area] : null;
  }
  return [home];
}

export type CallVerdict =
  | { allowed: true; areas: AreaKey[] }
  | { allowed: false; area: AreaKey | null; reason: RefusalReason; message: string };

/**
 * Judges one call against the grants, for the MCP gate and for the write lane:
 * the two read the table with their own connection and share this rule. Fails
 * closed: an unknown connection, a tool or source with no area, a missing,
 * expired or unreadable grant, or a table that cannot be read is a refusal.
 */
export function decideCall({
  connection,
  name,
  args,
  now,
  lookups,
  readGrant,
}: {
  connection: unknown;
  name: string;
  args?: CallArgs | null;
  now: number;
  lookups?: CallLookups;
  readGrant: (connection: Connection, area: AreaKey) => GrantRow | null | undefined;
}): CallVerdict {
  if (!isConnection(connection)) return { allowed: false, area: null, reason: 'no_connection', message: NO_CONNECTION };
  let areas: AreaKey[] | null;
  try {
    areas = areasForCall(name, args ?? {}, lookups);
  } catch (error) {
    if (!(error instanceof UnplacedCall)) throw error;
    return { allowed: false, area: null, reason: 'no_area', message: error.message };
  }
  if (!areas) return { allowed: false, area: null, reason: 'no_area', message: refusalMessage(name, connection, 'no_area') };
  for (const area of areas) {
    let row: GrantRow | null | undefined;
    try {
      row = readGrant(connection, area);
    } catch {
      return { allowed: false, area, reason: 'unavailable', message: refusalMessage(area, connection, 'unavailable') };
    }
    const judged = judgeGrant(row, area, connection, now);
    if (!judged.granted) return { allowed: false, area, reason: judged.reason, message: refusalMessage(area, connection, judged.reason) };
  }
  return { allowed: true, areas };
}

// ── The record of what each agent did ───────────────────────────────────────
// One row of agent_log per call, per grant change and per write that reached
// its place. It keeps names this app wrote and nothing else: never an
// argument, a result, a course, an amount or a text of the platforms.

export const AGENT_LOG_RETENTION_MS = 90 * DAY;

export type LogReason = Exclude<RefusalReason, 'not_recorded'> |'revoked' | 'missing_token' | 'invalid_args' | 'unknown_tool';

export type LogRow = {
  id: number;
  at: number;
  // call: what the gate decided. write: a change that went out, with its
  // result. granted, revoked, expired: the student's side.
  what: 'call' | 'write' | 'granted' | 'revoked' | 'expired';
  connection: Connection | null;
  tool: string | null;
  // The kind of ticket behind propose_action, confirm_action and cancel_action.
  action?: string | null;
  area: string | null;
  outcome: 'allowed' | 'refused' | 'done' | 'failed' | 'unknown';
  reason?: LogReason | null;
  // A preview, or the second step that carries it out.
  phase?: 'prepare' | 'execute' | null;
  actor?: 'app' | 'cli' | null;
};

export const AGENT_LOG_INSERT =
  'INSERT INTO agent_log (user_id, at, what, connection, tool, action, area, outcome, reason, phase, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** The values of AGENT_LOG_INSERT. A name this app does not know becomes null. */
export function agentLogValues(row: Partial<Record<keyof LogRow, unknown>> & { userId: number; at: number }): (string | number | null)[] {
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return [
    row.userId,
    row.at,
    text(row.what) ?? 'call',
    isConnection(row.connection) ? row.connection : null,
    own(TOOL_AREAS, row.tool) ? text(row.tool) : null,
    own(ACTION_KIND_AREAS, row.action) ? text(row.action) : null,
    isAreaKey(row.area) ? row.area : null,
    text(row.outcome),
    text(row.reason),
    text(row.phase),
    text(row.actor),
  ];
}

/** The names of one call that the record keeps, taken from its arguments. */
export function loggedCall(name: string, args: CallArgs & { dryRun?: unknown }, { ticketKind = () => null }: CallLookups = {}): Pick<LogRow, 'tool' | 'action' | 'phase'> {
  const area = own(TOOL_AREAS, name);
  if (!area) return { tool: null, action: null, phase: null };
  if (name === 'propose_action') return { tool: name, action: actionKind(args.payload?.kind), phase: 'prepare' };
  if (name === 'confirm_action') return { tool: name, action: actionKind(ticketKind(args.ticketId)), phase: 'execute' };
  if (name === 'cancel_action') return { tool: name, action: actionKind(ticketKind(args.ticketId)), phase: null };
  const twoSteps = areaOf(area).kind === 'write' && !ACTION_LANE_TOOLS.includes(name);
  return { tool: name, action: null, phase: twoSteps ? (args.dryRun === false ? 'execute' : 'prepare') : null };
}

function actionKind(value: unknown): string | null {
  return typeof value === 'string' && Object.hasOwn(ACTION_KIND_AREAS, value) ? value : null;
}

// What a reading tool reads: "Leyó tu horario".
const READS: Record<string, string> = {
  get_overview: 'tu resumen académico',
  get_cycle: 'tus materias del ciclo',
  get_schedule: 'tu horario',
  get_academics: 'tus notas',
  get_degree_progress: 'tu pénsum',
  find_courses: 'el catálogo de materias',
  suggest_load: 'lo que puedes inscribir',
  get_blockers: 'lo que te impide inscribirte',
  get_upcoming: 'tus próximas fechas',
  get_pva_courses: 'tus cursos de la PVA',
  get_pending: 'tus pendientes',
  get_pva_news: 'tus novedades de la PVA',
  get_pva_due: 'tus tareas',
  get_pva_assignment: 'tus tareas',
  get_pva_grades: 'tus notas',
  get_pva_announcements: 'tus anuncios de la PVA',
  get_pva_forum: 'tus foros',
  get_pva_section: 'el material de tus clases',
  search_pva_files: 'el material de tus clases',
  get_pva_file: 'el material de tus clases',
  get_pva_discussions: 'tus foros',
  get_activity: 'la actividad de tu cuenta',
  list_pending_actions: 'las acciones por confirmar',
};

// What the other tools do: when it happened, and as an infinitive.
type Deed = { did: string; to: string };
const SYNC: Deed = { did: 'Actualizó tus datos', to: 'actualizar tus datos' };
const DEEDS: Record<string, Deed> = {
  sync_now: SYNC,
  pva_save_submission: { did: 'Guardó un borrador de entrega en la PVA', to: 'guardar un borrador de entrega en la PVA' },
  pva_submit_for_grading: { did: 'Entregó una tarea en la PVA', to: 'entregar una tarea en la PVA' },
  pva_forum_reply: { did: 'Respondió en un foro de la PVA', to: 'responder en un foro de la PVA' },
  pva_forum_new_discussion: { did: 'Abrió un tema en un foro de la PVA', to: 'abrir un tema en un foro de la PVA' },
  pva_message_teacher: { did: 'Le escribió a un profesor por la PVA', to: 'escribirle a un profesor por la PVA' },
  pva_mark_notifications_read: { did: 'Marcó como leídas notificaciones de la PVA', to: 'marcar como leídas notificaciones de la PVA' },
  pva_alerts: { did: 'Cambió qué avisos de la PVA te llegan', to: 'cambiar qué avisos de la PVA te llegan' },
  micampus_add_to_cart: { did: 'Puso una materia en tu carrito', to: 'poner una materia en tu carrito' },
  micampus_remove_from_cart: { did: 'Sacó una materia de tu carrito', to: 'sacar una materia de tu carrito' },
  micampus_enroll: { did: 'Inscribió una materia', to: 'inscribir una materia' },
  micampus_drop: { did: 'Dio de baja una materia', to: 'dar de baja una materia' },
  micampus_watch: { did: 'Cambió la vigilancia de cupos', to: 'cambiar la vigilancia de cupos' },
  cancel_action: { did: 'Canceló una acción por confirmar', to: 'cancelar una acción por confirmar' },
};
const DEED_OF_ACTION: Record<string, Deed> = {
  sync: SYNC,
  add_to_cart: DEEDS.micampus_add_to_cart,
  enroll_from_cart: DEEDS.micampus_enroll,
  drop_class: DEEDS.micampus_drop,
  pva_save_submission: DEEDS.pva_save_submission,
  pva_submit_for_grading: DEEDS.pva_submit_for_grading,
  pva_forum_reply: DEEDS.pva_forum_reply,
};

const REFUSAL_NOTES: Record<LogReason, string | null> = {
  missing: 'No tiene ese permiso.',
  revoked: 'Le habías quitado ese permiso.',
  expired: 'Su permiso había vencido.',
  unreadable: 'El permiso guardado no se pudo leer.',
  unavailable: 'mikampus no había terminado de actualizarse.',
  no_area: 'mikampus no le reconoce un permiso a lo que pidió.',
  no_connection: 'No dijo desde qué conexión llamaba.',
  missing_token: 'Esta conexión no tiene encendida esa función.',
  invalid_args: 'Lo pidió de una forma que mikampus no acepta.',
  unknown_tool: null,
};

function deedOf(row: LogRow): Deed {
  const byAction = row.tool === 'cancel_action' ? undefined : own(DEED_OF_ACTION, row.action);
  const reads = own(READS, row.tool);
  return byAction ?? own(DEEDS, row.tool) ?? (reads ? { did: `Leyó ${reads}`, to: `leer ${reads}` } : { did: 'Hizo un cambio', to: 'hacer un cambio' });
}

const joined = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`);

function sentenceOf(row: LogRow, reads: string[], count: number): { sentence: string; note: string | null } {
  const times = count > 1 ? `, ${count} veces` : '';
  const area = isAreaKey(row.area) ? areaOf(row.area).label : 'un área';
  if (row.what === 'granted') return { sentence: `Le diste permiso para “${area}”.`, note: row.actor === 'cli' ? 'Desde la terminal.' : 'En Ajustes.' };
  if (row.what === 'revoked') return { sentence: `Le quitaste el permiso para “${area}”.`, note: row.actor === 'cli' ? 'Desde la terminal.' : 'En Ajustes.' };
  if (row.what === 'expired') return { sentence: `Venció su permiso para “${area}”.`, note: null };
  const deed = deedOf(row);
  if (row.outcome === 'refused') {
    const to = row.reason === 'unknown_tool' ? 'usar una herramienta que no existe' : deed.to;
    return { sentence: `Quiso ${to} y no pudo${times}.`, note: row.reason ? REFUSAL_NOTES[row.reason] ?? null : null };
  }
  if (row.what === 'write') {
    if (row.outcome === 'done') return { sentence: `${deed.did}.`, note: null };
    if (row.outcome === 'failed') return { sentence: `Intentó ${deed.to} y no se aceptó.`, note: null };
    return { sentence: `Intentó ${deed.to} y no se sabe si se hizo.`, note: 'Revísalo en la plataforma.' };
  }
  if (reads.length) return { sentence: `Leyó ${joined(reads)}${times}.`, note: null };
  if (row.phase === 'prepare') return { sentence: `Propuso ${deed.to}.`, note: 'Solo lo propuso: no cambió nada.' };
  // An allowed second step whose write never arrived: a spent token, a wrong
  // code, a preview that changed. A sync writes nothing on the platforms.
  if (row.phase === 'execute' && row.action !== 'sync') return { sentence: `Intentó ${deed.to} y no se completó.`, note: null };
  return { sentence: `${deed.did}${times}.`, note: null };
}

export type LogEntry = {
  // The newest row of the entry.
  id: number;
  at: number;
  connection: Connection | null;
  what: LogRow['what'];
  area: string | null;
  refused: boolean;
  count: number;
  // When each one happened, oldest first. At most the last MAX_TIMES.
  times: number[];
  sentence: string;
  note: string | null;
};

const FOLD_GAP_MS = 6 * HOUR;
const PAIR_GAP_MS = 10 * MINUTE;
const MAX_TIMES = 10;

// What repeats and says the same: reads of one area, and the same refusal.
function foldKey(row: LogRow): string | null {
  if (row.what !== 'call') return null;
  if (row.outcome === 'refused') return ['no', row.connection, row.tool, row.action, row.area, row.reason].join('|');
  return own(READS, row.tool) || row.tool === 'sync_now' ? [row.tool === 'sync_now' ? 'sync' : 'read', row.connection, row.area].join('|') : null;
}

/**
 * The rows as the student reads them, newest first. Repeated reads of one area
 * by one connection on the same day, with less than 6 hours between them, are
 * one entry with its count. A write takes the place of the call that made it.
 */
export function foldAgentLog(rows: readonly LogRow[]): LogEntry[] {
  type Group = { rows: LogRow[] };
  const groups: Group[] = [];
  const open = new Map<string, Group>();
  const calling = new Map<string, Group>();
  for (const row of [...rows].sort((a, b) => a.at - b.at || a.id - b.id)) {
    const group: Group = { rows: [row] };
    const pair = [row.connection, row.tool, row.action].join('|');
    if (row.what === 'call' && row.outcome === 'allowed' && row.phase === 'execute') calling.set(pair, group);
    if (row.what === 'write') {
      const call = calling.get(pair);
      if (call && row.at - call.rows[0].at <= PAIR_GAP_MS) call.rows = [];
      calling.delete(pair);
    }
    const key = foldKey(row);
    const previous = key ? open.get(key) : undefined;
    const before = previous?.rows.at(-1);
    if (previous && before && row.at - before.at <= FOLD_GAP_MS && localDayKey(row.at) === localDayKey(before.at)) {
      previous.rows.push(row);
      continue;
    }
    if (key) open.set(key, group);
    groups.push(group);
  }
  return groups
    .filter((group) => group.rows.length > 0)
    .map(({ rows: folded }) => {
      const newest = folded[folded.length - 1];
      const allowed = newest.what === 'call' && newest.outcome === 'allowed';
      const reads = allowed ? [...new Set(folded.map((row) => own(READS, row.tool)).filter((name) => name !== undefined))] : [];
      return {
        id: newest.id,
        at: newest.at,
        connection: newest.connection,
        what: newest.what,
        area: newest.area,
        refused: newest.outcome === 'refused',
        count: folded.length,
        times: folded.slice(-MAX_TIMES).map((row) => row.at),
        ...sentenceOf(newest, reads, folded.length),
      };
    })
    .sort((a, b) => b.at - a.at || b.id - a.id);
}

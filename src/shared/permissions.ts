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

// The tool error an agent gets when a call is refused. Spanish, names the area
// and says who grants it and where.
export function refusalMessage(key: string, connection: Connection | null, reason: 'missing' | 'expired' | 'unreadable' | 'no_area'): string {
  const where = connection
    ? `en Ajustes, Agentes de IA, o con \`mikampus permisos dar ${connection} ${key}\``
    : 'en Ajustes, Agentes de IA, o con `mikampus permisos`';
  if (reason === 'no_area') {
    return `Esta herramienta no tiene un área de permisos (${key}), así que no se ejecutó. Ningún agente puede usarla hasta que mikampus le asigne una.`;
  }
  const label = isAreaKey(key) ? areaOf(key).label : key;
  const what =
    reason === 'expired'
      ? `El permiso de este agente para “${label}” (${key}) venció.`
      : `Este agente no tiene permiso para “${label}” (${key}).`;
  return `${what} No se ejecutó nada. Solo el estudiante lo da, ${where}.`;
}

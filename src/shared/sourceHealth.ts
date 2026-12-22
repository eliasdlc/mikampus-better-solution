// Decides which sync sources stopped working, why, and whether the student has
// to hear about it. Pure: rows and `now` come in, a verdict comes out. The
// agent (src/sourceHealth.js) and the read lane of the MCP (src/mcp/read.js)
// each read the rows through their own connection and share this answer.

const HOUR = 60 * 60_000;

export type SourcePlatform = 'micampus' | 'pva' | 'public' | 'local';

export type SourceDescriptor = {
  key: string;
  label: string;
  platform: SourcePlatform;
  ttlMs: number;
  dependsOn: readonly string[];
};

// The part of the orchestrator registry that health needs. The registry itself
// (SOURCES in src/syncOrchestrator.js) reaches the write connection and the
// credentials, so the MCP read lane cannot import it.
// scripts/test-source-health.mjs fails if the two ever differ.
export const SOURCE_DESCRIPTORS: readonly SourceDescriptor[] = [
  { key: 'terms', label: 'Ciclos', platform: 'local', ttlMs: 6 * HOUR, dependsOn: [] },
  { key: 'mySchedule', label: 'Horario', platform: 'micampus', ttlMs: 12 * HOUR, dependsOn: ['terms'] },
  { key: 'enrollmentWindows', label: 'Ventana de inscripción', platform: 'micampus', ttlMs: 6 * HOUR, dependsOn: ['terms'] },
  { key: 'cart', label: 'Carrito', platform: 'micampus', ttlMs: HOUR / 6, dependsOn: ['terms'] },
  { key: 'grades', label: 'Notas', platform: 'micampus', ttlMs: 24 * HOUR, dependsOn: ['terms'] },
  { key: 'advisement', label: 'Avance', platform: 'micampus', ttlMs: 7 * 24 * HOUR, dependsOn: ['grades'] },
  { key: 'holds', label: 'Holds', platform: 'micampus', ttlMs: 12 * HOUR, dependsOn: [] },
  { key: 'account', label: 'Cuenta', platform: 'micampus', ttlMs: 12 * HOUR, dependsOn: [] },
  { key: 'evaluations', label: 'Evaluación profesoral', platform: 'micampus', ttlMs: 12 * HOUR, dependsOn: [] },
  { key: 'academicCalendar', label: 'Calendario académico', platform: 'public', ttlMs: 24 * HOUR, dependsOn: [] },
  { key: 'pvaIdentity', label: 'PVA: identidad', platform: 'pva', ttlMs: 6 * HOUR, dependsOn: [] },
  { key: 'pvaConfig', label: 'PVA: configuración del sitio', platform: 'pva', ttlMs: 24 * HOUR, dependsOn: ['pvaIdentity'] },
  { key: 'pvaCourses', label: 'PVA: materias', platform: 'pva', ttlMs: 12 * HOUR, dependsOn: ['pvaIdentity'] },
  { key: 'pvaCalendar', label: 'PVA: qué vence', platform: 'pva', ttlMs: HOUR / 4, dependsOn: ['pvaCourses'] },
  { key: 'pvaGrades', label: 'PVA: notas del aula', platform: 'pva', ttlMs: HOUR / 2, dependsOn: ['pvaCourses'] },
  { key: 'pvaAssignments', label: 'PVA: tareas', platform: 'pva', ttlMs: 6 * HOUR, dependsOn: ['pvaCourses'] },
  { key: 'pvaSubmissions', label: 'PVA: estado de mis entregas', platform: 'pva', ttlMs: HOUR / 2, dependsOn: ['pvaAssignments'] },
  { key: 'pvaContents', label: 'PVA: contenido de las materias', platform: 'pva', ttlMs: 24 * HOUR, dependsOn: ['pvaCourses'] },
  { key: 'pvaFiles', label: 'PVA: materiales', platform: 'pva', ttlMs: 12 * HOUR, dependsOn: ['pvaContents'] },
  { key: 'pvaForums', label: 'PVA: foros', platform: 'pva', ttlMs: 24 * HOUR, dependsOn: ['pvaCourses'] },
  { key: 'pvaNotifications', label: 'PVA: campanita', platform: 'pva', ttlMs: HOUR / 12, dependsOn: ['pvaForums'] },
  {
    key: 'pvaAlerts',
    label: 'PVA: avisos',
    platform: 'pva',
    ttlMs: HOUR / 12,
    dependsOn: ['pvaAssignments', 'pvaGrades', 'pvaNotifications', 'pvaForums'],
  },
];

export type SourceFacts = SourceDescriptor & {
  lastSuccessAt: string | null;
  // Last outcome the orchestrator stored: ok, error, paused, blocked, skipped.
  lastStatus: string | null;
  // Failed runs after the last success, any order.
  failedAt: readonly string[];
  lastError: string | null;
};

export type SourceStatus = 'ok' | 'stale' | 'failing' | 'never_synced' | 'not_applicable';

// What the student can do about it: enter again, wait out an outage, or use the
// platform directly because mikampus cannot read that screen.
type CauseKind = 'login' | 'network' | 'broken';
export type Cause = { id: string; kind: CauseKind; platform: SourcePlatform; root: string };

export type SourceHealth = {
  key: string;
  label: string;
  platform: SourcePlatform;
  status: SourceStatus;
  lastSuccessAt: string | null;
  cause: Cause | null;
  // Enough evidence to interrupt someone, which is more than being old.
  confirmed: boolean;
};

export const FAILURES_IN_A_ROW = 3;

// Retries are 30 min apart. Attempts closer than this are one failure: pressing
// "actualizar" three times during a one minute outage is not three in a row.
const SAME_FAILURE_MS = 15 * 60_000;

// A source with a TTL of 24 h is due once a day, so at 24 h it is late by
// minutes, not broken. It has to miss a whole cycle before it counts as stale.
export function staleAfterMs(ttlMs: number): number {
  return Math.max(24 * HOUR, 2 * ttlMs);
}

// SQLite's datetime('now') is UTC without a suffix; the agent writes ISO.
export function stampToMs(stamp: string | null): number | null {
  if (!stamp) return null;
  const ms = Date.parse(stamp.includes('T') ? stamp : `${stamp.replace(' ', 'T')}Z`);
  return Number.isNaN(ms) ? null : ms;
}

function countFailures(source: SourceFacts): number {
  const success = stampToMs(source.lastSuccessAt) ?? -Infinity;
  const times = source.failedAt
    .map(stampToMs)
    .filter((ms): ms is number => ms !== null && ms > success)
    .sort((a, b) => a - b);
  let count = 0;
  let previous = -Infinity;
  for (const ms of times) {
    if (ms - previous < SAME_FAILURE_MS) continue;
    count += 1;
    previous = ms;
  }
  return count;
}

const LOGIN_ERROR = /invalidtoken|accessexception|rechazó ese usuario|no hay (contraseña|credencial)|login falló/i;
const NETWORK_ERROR =
  /no hubo respuesta|respondió (429|5\d\d)|en vez de JSON|no es JSON|maintenance|sitepolicynotagreed|fetch failed|net::ERR_|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|post-login/i;

function causeOf(source: SourceFacts, byKey: ReadonlyMap<string, SourceFacts>): Cause | null {
  const { platform, key } = source;
  if (source.lastStatus === 'paused') return { id: `login:${platform}`, kind: 'login', platform, root: key };
  if (source.lastStatus === 'blocked') {
    const culprit = source.dependsOn
      .map((dependency) => byKey.get(dependency))
      .find((dependency) => dependency && ['error', 'blocked'].includes(dependency.lastStatus ?? ''));
    if (culprit) return causeOf(culprit, byKey);
  }
  if (!source.lastError) return null;
  if (LOGIN_ERROR.test(source.lastError)) return { id: `login:${platform}`, kind: 'login', platform, root: key };
  if (NETWORK_ERROR.test(source.lastError)) return { id: `network:${platform}`, kind: 'network', platform, root: key };
  return { id: `broken:${key}`, kind: 'broken', platform, root: key };
}

export function assessSources(sources: readonly SourceFacts[], now: number): SourceHealth[] {
  const byKey = new Map(sources.map((source) => [source.key, source]));
  return sources.map((source) => {
    const { key, label, platform, lastSuccessAt, lastStatus } = source;
    const base = { key, label, platform, lastSuccessAt };
    const syncedMs = stampToMs(lastSuccessAt);
    const paused = lastStatus === 'paused';
    // A rejected password deletes the credential, so "not linked" and "the
    // session expired" look the same. Data on screen tells them apart: with none,
    // the account was never linked and nothing here is out of date.
    if (lastStatus === 'skipped' || (paused && syncedMs === null)) {
      return { ...base, status: 'not_applicable', cause: null, confirmed: false };
    }

    const failures = countFailures(source);
    const old = syncedMs !== null && now - syncedMs > staleAfterMs(source.ttlMs);
    let status: SourceStatus = 'ok';
    if (!paused && failures >= FAILURES_IN_A_ROW) status = 'failing';
    else if (old) status = 'stale';
    else if (syncedMs === null) status = 'never_synced';

    return {
      ...base,
      status,
      cause: status === 'stale' || status === 'failing' ? causeOf(source, byKey) : null,
      // After a weekend with the laptop closed everything is old, and the first
      // attempt may run before the Wi-Fi is up. Age needs a second failed attempt.
      confirmed: status === 'failing' || (status === 'stale' && (paused || failures >= 2)),
    };
  });
}

// ── What the student reads ──────────────────────────────────────────────────

const PLATFORM_NAMES: Record<SourcePlatform, string> = {
  micampus: 'MiCampus',
  pva: 'la PVA',
  public: 'la página de PUCMM',
  local: 'mikampus',
};

function nextStep(cause: Cause | null): string {
  if (!cause) return 'mikampus lo vuelve a consultar solo.';
  if (cause.kind === 'login') {
    return cause.platform === 'pva'
      ? 'Cierra sesión en mikampus y vuelve a entrar para vincular la PVA otra vez.'
      : 'Inicia sesión en mikampus y se pone al día solo.';
  }
  if (cause.platform === 'local') return 'Reinicia mikampus para que lo intente de nuevo.';
  const place = PLATFORM_NAMES[cause.platform];
  return cause.kind === 'network'
    ? `mikampus sigue probando solo. Revisa tu internet y, si algo es urgente, míralo directo en ${place}.`
    : `mikampus sigue probando solo. Mientras tanto, confirma lo urgente directo en ${place}.`;
}

function dateText(stamp: string, now: number): string {
  const at = stampToMs(stamp) ?? now;
  const timeZone = 'America/Santo_Domingo';
  const year = (ms: number) => new Intl.DateTimeFormat('es-DO', { timeZone, year: 'numeric' }).format(ms);
  return new Intl.DateTimeFormat('es-DO', {
    timeZone,
    day: 'numeric',
    month: 'long',
    ...(year(at) === year(now) ? {} : { year: 'numeric' }),
  }).format(at);
}

function seenText(stamp: string | null, now: number): string {
  return stamp ? `lo que ves es del ${dateText(stamp, now)}` : 'todavía no hay nada guardado';
}

export type SourceProblem = {
  key: string;
  label: string;
  status: 'stale' | 'failing';
  lastSuccessAt: string | null;
  detail: string;
};

// The sources worth mentioning in a status output, each with its own next step.
export function sourceProblems(health: readonly SourceHealth[], now: number): SourceProblem[] {
  return health.flatMap(({ key, label, status, lastSuccessAt, cause }) =>
    status === 'stale' || status === 'failing'
      ? [{ key, label, status, lastSuccessAt, detail: `${label}: ${seenText(lastSuccessAt, now)}. ${nextStep(cause)}` }]
      : []
  );
}

// ── One notice per incident ─────────────────────────────────────────────────

// Unhealthy source key → ids of the causes the student already heard for it.
export type OpenIncidents = Record<string, string[]>;
export type HealthNotice = { title: string; body: string; key: string };

type Group = { cause: Cause; members: SourceHealth[] };

function groupTitle({ cause, members }: Group): string {
  const place = PLATFORM_NAMES[cause.platform];
  if (cause.kind === 'login') return `${place[0].toUpperCase()}${place.slice(1)} necesita que entres de nuevo`;
  if (cause.kind === 'network') return `mikampus no logra leer ${place}`;
  return `Sin actualizar: ${members.find((member) => member.key === cause.root)?.label ?? members[0].label}`;
}

function oldestSuccess(members: readonly SourceHealth[]): string | null {
  return members
    .map((member) => member.lastSuccessAt)
    .filter((stamp): stamp is string => stamp !== null)
    .sort((a, b) => (stampToMs(a) ?? 0) - (stampToMs(b) ?? 0))[0] ?? null;
}

function groupBody({ cause, members }: Group, now: number): string {
  const labels = members.map((member) => member.label.replace(/^PVA: /, ''));
  const shown = labels.length > 4 ? [...labels.slice(0, 3), 'otros datos'] : labels;
  const list = new Intl.ListFormat('es', { type: 'conjunction' }).format(shown);
  return `${list[0].toUpperCase()}${list.slice(1)}: ${seenText(oldestSuccess(members), now)}. ${nextStep(cause)}`;
}

/**
 * Compares today's health with what was already told. Returns at most one
 * notice, however many causes appear at once, and the incidents to remember. A
 * source that recovered leaves the list without a word.
 */
export function planHealthNotice(
  health: readonly SourceHealth[],
  open: Readonly<OpenIncidents>,
  now: number
): { notice: HealthNotice | null; open: OpenIncidents } {
  const next: OpenIncidents = {};
  const groups = new Map<string, Group>();
  for (const source of health) {
    if (source.status !== 'stale' && source.status !== 'failing') continue;
    if (open[source.key]) next[source.key] = [...open[source.key]];
    if (!source.cause) continue;
    const group = groups.get(source.cause.id) ?? { cause: source.cause, members: [] };
    group.members.push(source);
    groups.set(source.cause.id, group);
  }

  const toldAnywhere = new Set(Object.values(next).flat());
  const wasTold = ({ cause, members }: Group) => {
    if (cause.kind === 'broken') return next[cause.root]?.includes(cause.id) ?? false;
    if (toldAnywhere.has(cause.id)) return true;
    // An outage changes nothing for someone who already knows these are stale.
    return cause.kind === 'network' && members.every((member) => next[member.key]);
  };
  const told = [...groups.values()].filter(wasTold);
  const news = [...groups.values()].filter(
    (group) => !wasTold(group) && group.members.some((member) => member.confirmed)
  );

  for (const { cause, members } of [...told, ...news]) {
    for (const { key } of members) next[key] = [...new Set([...(next[key] ?? []), cause.id])];
  }
  if (!news.length) return { notice: null, open: next };

  const single = news.length === 1;
  return {
    notice: {
      title: single ? groupTitle(news[0]) : 'Hay datos sin actualizar',
      body: news.map((group) => (single ? groupBody(group, now) : `${groupTitle(group)}. ${groupBody(group, now)}`)).join('\n'),
      key: `source-health:${news.map(({ cause, members }) => `${cause.id}@${oldestSuccess(members) ?? 'never'}`).join('|')}`,
    },
    open: next,
  };
}

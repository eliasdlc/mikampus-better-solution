// Avisos in the agent: the clock that sends one digest a day and the three
// notices apart (src/shared/panel/digest.ts has the rules and the words).
//
// It only reads the database, never a platform. Hoy, Cambios and the board are
// read through the same panel router the screens use (src/panelApi.js), so the
// digest says what Hoy says, and the payment date arrives the day the Dinero
// card gets one, with no second reader to keep in step.
//
// Preferences and what already went out live in app_meta, so a restart never
// sends the same digest or notice twice. Like classReminders.js, the tick is a
// function of `now` and the clock only calls it.
import { db } from './db.js';
import { readMeta, readMetaJson, writeMeta, writeMetaJson } from './appMeta.js';
import { readSourceFacts } from './sourceFacts.js';
import { assessSources, stampToMs } from './shared/sourceHealth.ts';
import { DAY, startOfLocalDay, toLocalIso } from './shared/panel/time.ts';
import { DEFAULT_DIGEST_TIME, apartNotices, buildDigest, digestDecision, isDigestTime } from './shared/panel/digest.ts';
import { createPanelRouter } from './panelApi.js';
import { deliveryFor } from './notify.js';
import * as scheduler from './scheduler.js';

const KEY_TIME = 'avisos.digestTime';
const KEY_DIGEST = 'avisos.digestEnabled';
const KEY_APART = 'avisos.apartEnabled';
const KEY_LAST = 'avisos.lastDigest';
const KEY_SENT = 'avisos.sentApart';

// A key that went out is remembered this long: past it, its date is history.
const SENT_MEMORY_MS = 60 * DAY;

// ── Preferences ────────────────────────────────────────────────────────────

export function avisoSettings() {
  const time = readMeta(KEY_TIME);
  return {
    time: isDigestTime(time) ? time : DEFAULT_DIGEST_TIME,
    // Both on by default: they replace the interruptions that stopped (notify.js).
    digestEnabled: readMeta(KEY_DIGEST) !== '0',
    apartEnabled: readMeta(KEY_APART) !== '0',
  };
}

export function setAvisoSettings({ time, digestEnabled, apartEnabled } = {}) {
  if (time !== undefined) {
    if (!isDigestTime(time)) throw new Error('La hora va como HH:MM, de 00:00 a 23:59');
    writeMeta(KEY_TIME, time);
  }
  if (digestEnabled !== undefined) writeMeta(KEY_DIGEST, digestEnabled ? '1' : '0');
  if (apartEnabled !== undefined) writeMeta(KEY_APART, apartEnabled ? '1' : '0');
  return avisoSettings();
}

/** The last digest that really went out: { day, sentAt, title, lines }, or null. */
export function lastDigest() {
  return readMetaJson(KEY_LAST, null);
}

// ── Reading what the panel reads ───────────────────────────────────────────

/** One GET of the panel router, in process: what the screen would receive. */
export function readPanel(router, url, userId) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        if (this.statusCode >= 400) reject(new Error(body?.error ?? `${url} respondió ${this.statusCode}`));
        else resolve(body);
      },
    };
    router.handle({ method: 'GET', url, originalUrl: url, headers: {}, userId }, res, (err) =>
      reject(err ?? new Error(`${url} no existe en el panel`))
    );
  });
}

// A platform is failing when any of its sources is: its data is from the
// oldest good reading among them.
function failingPlatforms(userId, now) {
  const health = assessSources(readSourceFacts((sql, params) => db.prepare(sql).all(...params), userId), now);
  const byPlatform = new Map();
  for (const source of health) {
    if (source.status !== 'failing' || source.platform === 'local') continue;
    const at = stampToMs(source.lastSuccessAt);
    const seen = byPlatform.get(source.platform);
    if (!seen) byPlatform.set(source.platform, at);
    else if (at === null || (seen !== null && at < seen)) byPlatform.set(source.platform, at);
  }
  return [...byPlatform].map(([platform, lastSuccessAt]) => ({ platform, lastSuccessAt }));
}

// What went only to the feed since the last digest (or since yesterday).
function feedOnlyCount(since) {
  const rows = db.prepare('SELECT key, created_at AS createdAt FROM notifications').all();
  return rows.filter((row) => {
    const at = stampToMs(row.createdAt);
    return at !== null && at > since && deliveryFor(row) === 'feed';
  }).length;
}

/** The digest of `now`, read from the database. */
export async function composeDigest(userId, { now, router = createPanelRouter({ clock: () => now }) }) {
  const [hoy, cambios] = await Promise.all([readPanel(router, '/hoy', userId), readPanel(router, '/cambios', userId)]);
  const last = lastDigest();
  const since = last?.sentAt ? Date.parse(last.sentAt) : startOfLocalDay(now) - DAY;
  return buildDigest(
    { agenda: hoy.agenda, changes: cambios.items, failing: failingPlatforms(userId, now), feedOnly: feedOnlyCount(since) },
    now
  );
}

// The inputs of the three notices, from the reading of Hoy.
export function apartInputs(hoy) {
  const cards = [...(hoy.board?.soon ?? []), ...(hoy.board?.later ?? [])];
  const dinero = cards.find((card) => card.key === 'dinero');
  const inscripcion = cards.find((card) => card.key === 'inscripcion');
  const quizzes = (hoy.week?.days ?? [])
    .flatMap((day) => day.items)
    .filter((item) => item.kind === 'quiz')
    .map((item) => ({
      id: item.id,
      title: item.title,
      courseLabel: item.courseLabel,
      closesAt: Date.parse(item.cutoffAt ?? item.dueAt),
      // The database does not keep how many attempts a quiz has: null, never
      // guessed from the title. The notice starts working the day it does.
      attempts: item.attempts ?? null,
    }));
  const window = inscripcion?.summary?.window ?? null;
  return {
    quizzes,
    payment: { dueAt: dinero?.dueAt ? Date.parse(dinero.dueAt) : null },
    appointment: window ? { termCode: window.termCode, startsAt: window.startsAt, precision: window.precision } : null,
  };
}

// ── The tick ───────────────────────────────────────────────────────────────

function emitDigest(userId, digest, now, emit) {
  const record = { day: digest.day, sentAt: toLocalIso(now), title: digest.title, lines: digest.lines };
  // Written before it goes out: a crash in between loses one digest rather
  // than sending it twice.
  writeMetaJson(KEY_LAST, record);
  emit({
    type: 'notice',
    userId,
    level: 'info',
    title: digest.title,
    body: digest.lines.join(' '),
    key: `digest:${digest.day}`,
    link: '/hoy',
  });
  return record;
}

/**
 * Sends what is due at `now`: the digest at its hour (or on waking, while it is
 * still useful) and each notice apart once per thing and date.
 */
export async function runDigestTick(userId, { now = Date.now(), emit = scheduler.emitEvent, router } = {}) {
  const settings = avisoSettings();
  const panel = router ?? createPanelRouter({ clock: () => now });
  const sent = { digest: null, apart: [] };

  if (settings.digestEnabled) {
    const decision = digestDecision({ now, time: settings.time, lastDay: lastDigest()?.day ?? null });
    if (decision === 'send') sent.digest = emitDigest(userId, await composeDigest(userId, { now, router: panel }), now, emit);
  }

  if (settings.apartEnabled) {
    const memory = readMetaJson(KEY_SENT, {});
    const kept = Object.fromEntries(Object.entries(memory).filter(([, at]) => now - at < SENT_MEMORY_MS));
    const hoy = await readPanel(panel, '/hoy', userId);
    for (const notice of apartNotices({ ...apartInputs(hoy), digestTime: settings.time }, now)) {
      if (kept[notice.key]) continue;
      kept[notice.key] = now;
      writeMetaJson(KEY_SENT, kept);
      emit({ type: 'notice', userId, level: 'info', urgency: 'critical', ...notice });
      sent.apart.push(notice.key);
    }
    if (Object.keys(kept).length !== Object.keys(memory).length) writeMetaJson(KEY_SENT, kept);
  }
  return sent;
}

// ── The clock ──────────────────────────────────────────────────────────────

const TICK_MS = 60_000;
let timer = null;
let running = false;

export function startDigestClock(userId, { emit = scheduler.emitEvent, clock = () => Date.now() } = {}) {
  if (timer) return timer;
  const tick = () => {
    // One tick at a time: a slow read never overlaps the next minute.
    if (running) return;
    running = true;
    runDigestTick(userId, { now: clock(), emit })
      .catch((err) => console.warn(`[avisos] no se pudo evaluar el resumen: ${err.message}`))
      .finally(() => {
        running = false;
      });
  };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  // On start too: an agent that wakes after the hour decides right away.
  tick();
  return timer;
}

export function stopDigestClock() {
  clearInterval(timer);
  timer = null;
}

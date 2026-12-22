// The rules behind Ahora and Hoy that live in the browser: which task comes
// first, the "Elegir otra" options, the progress of the day and how a duration
// reads. Pure: the clock is always an argument and nothing reaches the network.
import assert from 'node:assert/strict';

const { duration, clockOf, readAtLabel } = await import('../web/src/panel/ahora/time.ts');
const { tasksFrom, chooseTask, progressToday, whenLine, afterNow } = await import('../web/src/panel/ahora/tasks.ts');

// ── Durations: one formatter, never a zero invented from a missing value ────
assert.equal(duration(130), '2 h 10 min');
assert.equal(duration(60), '1 h');
assert.equal(duration(45), '45 min');
assert.equal(duration(0), 'menos de 1 min');
assert.equal(duration(-5), 'menos de 1 min', 'a deadline just passed is not a negative time');
assert.equal(duration(2 * 24 * 60 + 180), '2 días', 'past two days the hours are noise');
assert.equal(duration(1500), '1 día 1 h', 'under two days the hours still help');
assert.equal(duration(null), 'sin dato');

// ── The wall clock of an ISO with the Santo Domingo offset, whatever the machine's zone is ──
assert.equal(clockOf('2027-01-19T23:59:00-04:00'), '11:59 p. m.');
assert.equal(clockOf('2027-01-19T08:05:00-04:00'), '8:05 a. m.');
assert.equal(clockOf(null), 'sin hora');
// The sync log keeps UTC without a Z: it is read as UTC, then shown in local time.
assert.match(readAtLabel('2027-01-19 17:48:00') ?? '', /^\d{1,2}:\d{2} [ap]\. m\.$/);
assert.equal(readAtLabel(null), null);

// ── An action's answer survives a reload: the cache and the kept reading move together ──
{
  const { keepReading } = await import('../web/src/panel/ahora/usePanelQuery.ts');
  const stored = new Map();
  const cached = new Map();
  globalThis.window = { sessionStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) } };
  keepReading({ setQueryData: (key, data) => cached.set(key.join('/'), data) }, 'ahora', { taskKey: 'event:2' });
  assert.deepEqual(cached.get('panel/ahora'), { taskKey: 'event:2' });
  assert.deepEqual(JSON.parse(stored.get('mikampus-panel:ahora')).data, { taskKey: 'event:2' }, 'a reload right after starting a task still shows it');
  delete globalThis.window;
}

// ── Between terms, the empty screen says when the next one starts ────────────
{
  const { termAheadLine } = await import('../web/src/panel/ahora/tasks.ts');
  assert.equal(termAheadLine({ label: 'Mayo de 2027', startsOn: '2027-05-10' }), 'Mayo de 2027 empieza el lunes 10 de mayo.');
  assert.equal(termAheadLine(null), null);
  assert.equal(termAheadLine(undefined), null, 'una lectura guardada de antes no trae el dato');
}

// ── Tasks: what is pending, soonest first ───────────────────────────────────
const item = (kind, id, title, at, extra = {}) => ({
  kind, id, title, courseLabel: 'Redes I', at, dueAt: at, cutoffAt: null, opensAt: null, dateChanged: false, attempts: null, url: `https://pva.test/${id}`, ...extra,
});
const hoy = {
  today: '2027-01-19',
  agenda: [
    { kind: 'class', id: '1:0', title: 'Redes I', courseCode: 'TST-204', component: 'TEO', room: 'B-110', at: '2027-01-19T10:00:00-04:00', endsAt: '2027-01-19T12:00:00-04:00', ongoing: false, past: true },
    { kind: 'delivered', id: 'event:1', title: 'Foro 1', courseLabel: 'Redes I', at: '2027-01-19T09:00:00-04:00', submittedAt: '2027-01-19T08:52:00-04:00', submitted: true, past: true, url: null },
    { kind: 'due', id: 'event:2', title: 'Taller 3', courseLabel: 'Bases de datos II', at: '2027-01-19T23:59:00-04:00', submittedAt: null, submitted: false, past: false, url: 'https://pva.test/event:2' },
  ],
  week: {
    days: [
      { date: '2027-01-20', weekday: 'We', daysFromToday: 1, items: [item('quiz', 'event:5', 'Cuestionario 2', '2027-01-21T23:59:00-04:00'), item('rescue', 'event:3', 'Práctica 2', '2027-01-20T23:59:00-04:00', { dueAt: '2027-01-18T23:59:00-04:00', cutoffAt: '2027-01-20T23:59:00-04:00' })] },
      { date: '2027-01-21', weekday: 'Th', daysFromToday: 2, items: [item('due', 'event:4', 'Informe de laboratorio 1', '2027-01-21T23:59:00-04:00', { dateChanged: true })] },
    ],
    rescue: [item('rescue', 'event:9', 'Foro viejo', '2027-01-26T23:59:00-04:00')],
    lost: [],
  },
};
const now = Date.parse('2027-01-19T13:50:00-04:00');
const tasks = tasksFrom(hoy, now);
assert.deepEqual(tasks.map((t) => t.key), ['event:2', 'event:3', 'event:4', 'event:5', 'event:9'], 'por la hora que cuenta, la más próxima primero; lo entregado no entra');
assert.equal(tasks[0].kind, 'due');
assert.equal(tasks[0].url, 'https://pva.test/event:2');
assert.equal(tasks[0].firstStep, 'Abre la tarea en la PVA', 'el primer paso sale del tipo de tarea, no de un dato inventado');
assert.equal(tasks[0].keyLabel, 'Abrir en la PVA');
assert.equal(tasks.find((t) => t.key === 'event:5').firstStep, 'Abre el cuestionario en la PVA');
assert.equal(tasks.find((t) => t.key === 'event:4').dateChanged, true);
assert.ok(tasks.every((t) => t.pending), 'cada una sigue sin entregarse: Listo no la entrega');
assert.deepEqual(tasks.map((t) => t.minutesLeft).slice(0, 2), [609, 2049], 'minutos reales hasta la hora que cuenta');

// A task with no link says so and does not pretend to open one.
const noLink = tasksFrom({ ...hoy, agenda: [{ ...hoy.agenda[2], url: null }], week: { days: [], rescue: [], lost: [] } }, now)[0];
assert.equal(noLink.url, null);
assert.equal(noLink.firstStep, 'Busca la tarea en la PVA');
assert.equal(noLink.keyLabel, 'Empezar');
// A link that is not http(s) is never offered (text from the platform is data).
const evil = tasksFrom({ ...hoy, agenda: [{ ...hoy.agenda[2], url: 'javascript:alert(1)' }], week: { days: [], rescue: [], lost: [] } }, now)[0];
assert.equal(evil.url, null);

// An overdue one today that nobody can still rescue is not a task.
const overdue = { ...hoy.agenda[2], id: 'event:7', past: true, at: '2027-01-19T09:00:00-04:00' };
assert.deepEqual(tasksFrom({ ...hoy, agenda: [overdue], week: { days: [], rescue: [], lost: [] } }, now), []);

// ── Choosing: the first one, and at most 3 others ───────────────────────────
const choice = chooseTask(tasks, null);
assert.equal(choice.current.key, 'event:2');
assert.deepEqual(choice.others.map((t) => t.key), ['event:3', 'event:4', 'event:5'], '"Elegir otra" da 3 como máximo');
const picked = chooseTask(tasks, 'event:5');
assert.equal(picked.current.key, 'event:5', 'la que el estudiante eligió pasa a ser la actual');
assert.ok(!picked.others.some((t) => t.key === 'event:5'));
assert.equal(chooseTask(tasks, 'event:404').current.key, 'event:2', 'una elegida que ya no existe se ignora');
assert.deepEqual(chooseTask([], null), { current: null, others: [] });

// ── The line under the title ────────────────────────────────────────────────
assert.equal(whenLine(tasks[0], hoy.today), 'Vence hoy a las 11:59 p. m.');
assert.equal(whenLine(tasks[1], hoy.today), 'La aceptan hasta mañana, 11:59 p. m.');
assert.equal(whenLine(tasks.find((t) => t.key === 'event:5'), hoy.today), 'Cierra el jue 21 ene a las 11:59 p. m.');

// ── Progress of the day: done marks over what is left today ─────────────────
assert.deepEqual(progressToday(tasks, [], hoy.today), { done: 0, total: 1 });
assert.deepEqual(progressToday(tasks, [{ taskKey: 'event:2' }], hoy.today), { done: 1, total: 1 }, 'una hecha ya no cuenta como pendiente');
assert.deepEqual(progressToday(tasks, [{ taskKey: 'event:5' }], hoy.today), { done: 1, total: 2 }, 'una hecha que no vencía hoy suma a los dos lados');
assert.equal(progressToday([], [], hoy.today), null, 'sin tareas de hoy no hay barra');

// ── After now, today: what is left of the agenda ────────────────────────────
const left = afterNow(
  [
    ...hoy.agenda,
    { kind: 'class', id: '2:0', title: 'Ética profesional', courseCode: 'TST-202', component: 'TEO', room: 'A-102', at: '2027-01-19T16:00:00-04:00', endsAt: '2027-01-19T18:00:00-04:00', ongoing: false, past: false },
  ],
  'event:2'
);
assert.deepEqual(left.map((entry) => entry.id), ['2:0'], 'sin lo que ya pasó y sin la tarea que ya se muestra arriba');

console.log('✓ panel Ahora: duraciones, tareas, elegir otra, progreso del día');

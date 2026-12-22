// Nothing enrolls or drops by itself (DESIGN.md, Inscripción ronda 4): only a
// route the student confirms in that moment (src/server.js) and the write lane
// (src/writeLane.js) may reach the MiCampus enroll and drop flows.
//
// The flows live in src/peoplesoft/enroll.js and src/peoplesoft/dropClass.js.
// src/enrollments.js holds the student's manual enrollment over the whole
// cart and is the only other module allowed to import enroll.js; its runner in
// turn may only be imported by the confirmed routes and the write lane
// (src/scheduler.js re-exports it for them and must never call it).
//
// This reads source text, not the module graph at runtime, so it also catches
// a dynamic import('./peoplesoft/enroll.js') inside a timer.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');

const RULE =
  'Nada se inscribe solo: only src/server.js (confirmed routes) and src/writeLane.js (write lane) may reach enroll or drop. ' +
  'Move the call behind a route the student confirms instead of widening this list.';

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(m?js|ts)$/.test(name) ? [full] : [];
  });
}

const files = walk(src).map((file) => ({ rel: path.relative(root, file).split(path.sep).join('/'), text: readFileSync(file, 'utf8') }));

// Strip comments so a note that names a module does not count as an import.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

// By file name, so a sibling's './enroll.js' inside src/peoplesoft counts too.
const FLOWS = /['"`][^'"`]*\/(enroll|dropClass)\.js['"`]/;
const FLOW_FILES = new Set(['src/peoplesoft/enroll.js', 'src/peoplesoft/dropClass.js']);
const FLOW_IMPORTERS = new Set(['src/server.js', 'src/writeLane.js', 'src/enrollments.js']);

const importersOfFlows = (list) => list
  .filter((file) => !FLOW_FILES.has(file.rel) && !FLOW_IMPORTERS.has(file.rel))
  .filter((file) => FLOWS.test(code(file.text)))
  .map((file) => file.rel);
const flowOffenders = importersOfFlows(files);
assert.deepEqual(flowOffenders, [], `${RULE}\nThese import the enroll or drop flow: ${flowOffenders.join(', ')}`);

const RUNNER = /['"`][^'"`]*\/enrollments\.js['"`]/;
const RUNNER_IMPORTERS = new Set(['src/server.js', 'src/writeLane.js', 'src/scheduler.js']);
const runnerOffenders = files
  .filter((file) => file.rel !== 'src/enrollments.js' && !RUNNER_IMPORTERS.has(file.rel))
  .filter((file) => RUNNER.test(code(file.text)))
  .map((file) => file.rel);
assert.deepEqual(runnerOffenders, [], `${RULE}\nThese import the manual enrollment runner: ${runnerOffenders.join(', ')}`);

// cron.js, syncOrchestrator.js and others hold the whole scheduler module, so
// the runner is also one scheduler.runEnrollNow() away without any import.
const RUNNER_NAMERS = new Set(['src/server.js', 'src/writeLane.js', 'src/scheduler.js', 'src/enrollments.js']);
const namersOfRunner = (list) => list
  .filter((file) => !RUNNER_NAMERS.has(file.rel) && /\brunEnrollNow\b/.test(code(file.text)))
  .map((file) => file.rel);
const namers = namersOfRunner(files);
assert.deepEqual(namers, [], `${RULE}\nThese name runEnrollNow: ${namers.join(', ')}`);

// Inside server.js only the two routes the student confirms may run a flow: not
// a timer, not the start.
const serverCode = code(files.find((file) => file.rel === 'src/server.js').text);
const confirmedRoute = (url) => {
  const start = serverCode.indexOf(`app.post('${url}'`);
  assert.ok(start >= 0, `POST ${url} exists`);
  return serverCode.slice(start, serverCode.indexOf('\n});', start));
};
const calls = (text) => (text.match(/\b(runEnrollNow|dropClass)\s*\(/g) ?? []).length;
assert.equal(
  calls(serverCode),
  calls(confirmedRoute('/api/enroll')) + calls(confirmedRoute('/api/my-schedule/drop')),
  `${RULE}\nsrc/server.js runs a flow outside POST /api/enroll and POST /api/my-schedule/drop.`
);

// The rules catch what they are for.
const probe = (rel, text) => [{ rel, text }];
assert.equal(importersOfFlows(probe('src/cron.js', "await import('./peoplesoft/enroll.js')")).length, 1);
assert.equal(importersOfFlows(probe('src/peoplesoft/x.js', "import { dropClass } from './dropClass.js';")).length, 1);
assert.equal(importersOfFlows(probe('src/cron.js', '// see ./peoplesoft/enroll.js')).length, 0);
assert.equal(namersOfRunner(probe('src/cron.js', 'setTimeout(() => scheduler.runEnrollNow(1), 5)')).length, 1);

// The scheduler keeps the watcher that only reads seats. It may hand the
// runner to the routes, never call it.
const scheduler = code(files.find((file) => file.rel === 'src/scheduler.js').text);
assert.ok(!/runEnrollNow\s*\(/.test(scheduler), `${RULE}\nsrc/scheduler.js calls runEnrollNow.`);
assert.ok(!/\b(enrollFromCart|finishPreparedEnrollment|prepareEnrollment|dropClass)\b/.test(scheduler), `${RULE}\nsrc/scheduler.js names an enroll or drop flow.`);

console.log('✓ nada se inscribe solo: solo las rutas confirmadas y la write lane llegan a inscribir o dar de baja');

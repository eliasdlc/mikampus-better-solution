// Nothing enrolls or drops by itself (DESIGN.md, Inscripción ronda 4): only a
// review the student confirms sends anything to MiCampus. This guards the wires:
//
//   src/peoplesoft/enroll.js, dropClass.js   the two flows, with the only clicks
//   src/enrollments.js                       MiCampus as an object, `enrollmentPortal`
//   src/enrollmentReview.js                  the only caller of its submit and drop,
//                                            and it receives the portal, never imports it
//   src/server.js                            hands the portal over, two routes confirm
//   src/writeLane.js                         an agent: without a review both flows refuse
//
// This reads source text, not the module graph at runtime, so it also catches
// a dynamic import('./peoplesoft/enroll.js') inside a timer.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const RULE =
  'Nada se inscribe solo: an enroll or a drop goes out only from a review the student confirms (src/enrollmentReview.js). ' +
  'Make a review and confirm it instead of widening this list.';

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(m?js|ts)$/.test(name) ? [full] : [];
  });
}
const read = (dir) => walk(path.join(root, dir)).map((file) => ({ rel: path.relative(root, file).split(path.sep).join('/'), text: readFileSync(file, 'utf8') }));
const files = read('src');
const demo = read('scripts/demo');

// Strip comments so a note that names a module does not count as an import.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const source = (rel) => code(files.find((file) => file.rel === rel).text);

/** Files of `list` whose code matches and that are not in `allowed`. */
const offenders = (list, pattern, allowed) => list.filter((file) => !allowed.includes(file.rel) && pattern.test(code(file.text))).map((file) => file.rel);
const only = (pattern, allowed, what) => {
  const found = offenders(files, pattern, allowed);
  assert.deepEqual(found, [], `${RULE}\nThese ${what}: ${found.join(', ')}`);
};

// By file name, so a sibling's './enroll.js' inside src/peoplesoft counts too.
const FLOWS = /['"`][^'"`]*\/(enroll|dropClass)\.js['"`]/;
const PORTAL_MODULE = /['"`][^'"`]*\/enrollments\.js['"`]/;
const PORTAL = /\benrollmentPortal\b/;
const RUNNER = /\brunEnrollNow\b/;

only(FLOWS, ['src/enrollments.js', 'src/writeLane.js'], 'import the enroll or drop flow');
only(PORTAL_MODULE, ['src/server.js', 'src/scheduler.js'], 'import src/enrollments.js');
only(PORTAL, ['src/enrollments.js', 'src/server.js', 'src/scheduler.js'], 'name the portal that enrolls');
only(RUNNER, ['src/enrollments.js', 'src/scheduler.js', 'src/writeLane.js'], 'name runEnrollNow');
// The two recons name the button only to report that they did not touch it.
only(/Finish Enrolling/, ['src/peoplesoft/enroll.js', 'src/recon-reconciliation.js'], 'know the button that enrolls');
only(/Finish Dropping/, ['src/peoplesoft/dropClass.js', 'src/recon-drop.js'], 'know the button that drops');
only(/\.(submit|drop)\s*\(\s*userId/, ['src/enrollmentReview.js'], 'send to the portal');

// The reviews never reach for the real portal: whoever builds them passes one.
// So the demo and the tests, which pass theirs, cannot touch MiCampus.
const REACHES = /['"`][^'"`]*\/(enroll|dropClass|enrollments|session|scheduler)\.js['"`]|['"`]playwright['"`]/;
assert.ok(!REACHES.test(source('src/enrollmentReview.js')), `${RULE}\nsrc/enrollmentReview.js imports the portal instead of receiving it.`);
assert.deepEqual(offenders(demo, REACHES, []), [], 'the demo must not load the real portal: give it the one in memory (scripts/demo/)');

// Each send is written once: in the function that claims a review first.
const review = source('src/enrollmentReview.js');
for (const [name, send] of [['confirmEnroll', 'portal.submit('], ['confirmDrop', 'portal.drop(']]) {
  assert.equal(review.split(send).length - 1, 1, `${send}) appears once`);
  const body = review.slice(review.indexOf(`async function ${name}`));
  const claims = body.indexOf('claim(');
  assert.ok(claims > 0 && claims < body.indexOf(send) && body.indexOf(send) < body.indexOf('\n}'), `${name} claims the review before it sends`);
}

// Inside server.js only the two routes the student confirms may send: not a
// timer, not the start.
const server = source('src/server.js');
const confirms = (text) => (text.match(/\benrollmentReviews\.(enroll|drop)\b/g) ?? []).length;
const route = (url) => {
  const start = server.indexOf(`app.post('${url}'`);
  assert.ok(start >= 0, `POST ${url} exists`);
  return server.slice(start, server.indexOf('\n});', start));
};
assert.equal(confirms(route('/api/enroll')), 1);
assert.equal(confirms(route('/api/my-schedule/drop')), 1);
assert.equal(confirms(server), 2, `${RULE}\nsrc/server.js confirms outside POST /api/enroll and POST /api/my-schedule/drop.`);
assert.ok(!RUNNER.test(server), 'the server does not know the runner of the write lane');

// The scheduler reads what happened with a send, and never makes one.
const scheduler = source('src/scheduler.js');
assert.ok(!/runEnrollNow\s*\(/.test(scheduler), `${RULE}\nsrc/scheduler.js calls runEnrollNow.`);
assert.ok(!/\b(enrollFromCart|finishPreparedEnrollment|prepareEnrollment|dropClass|confirmEnroll|confirmDrop)\b/.test(scheduler), `${RULE}\nsrc/scheduler.js names an enroll or drop flow.`);
assert.equal(scheduler.match(/\benrollmentPortal\b/g).length, 2, 'the scheduler hands the portal to recoverReviews and nothing else');
assert.match(scheduler, /recoverReviews\(\{ portal: enrollmentPortal/);

// The rules catch what they are for.
const probe = (rel, text) => [{ rel, text }];
assert.equal(offenders(probe('src/cron.js', "await import('./peoplesoft/enroll.js')"), FLOWS, []).length, 1);
assert.equal(offenders(probe('src/peoplesoft/x.js', "import { dropClass } from './dropClass.js';"), FLOWS, []).length, 1);
assert.equal(offenders(probe('src/cron.js', '// see ./peoplesoft/enroll.js'), FLOWS, []).length, 0);
assert.equal(offenders(probe('src/cron.js', 'setTimeout(() => scheduler.runEnrollNow(1), 5)'), RUNNER, []).length, 1);
assert.equal(offenders(probe('scripts/demo/x.mjs', "import { enrollmentPortal } from '../../src/enrollments.js';"), REACHES, []).length, 1);

console.log('✓ nada se inscribe solo: solo una revisión confirmada llega a inscribir o dar de baja');

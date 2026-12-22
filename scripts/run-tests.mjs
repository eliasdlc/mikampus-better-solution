// Runs every scripts/test-*.mjs, each in its own process with its own empty data
// dir. A new test only needs its file: nothing to register, so two branches that
// add one never conflict, and two suites at once never share a database.
//
//   node scripts/run-tests.mjs             everything
//   node scripts/run-tests.mjs mcp pva     only files whose name contains a word
//   MIKAMPUS_TEST_JOBS=1                   one at a time
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultDataDir } from '../src/paths.js';

// These build and install packages. They have their own smoke:* script.
const SEPARATE = new Set(['test-distribution.mjs', 'test-npm-package.mjs', 'test-packaging.mjs']);

const dir = path.dirname(fileURLToPath(import.meta.url));
const words = process.argv.slice(2);
const files = (await readdir(dir))
  .filter((name) => /^test-.*\.mjs$/.test(name) && !SEPARATE.has(name))
  .filter((name) => words.length === 0 || words.some((word) => name.includes(word)))
  .sort();

if (files.length === 0) {
  console.error(`No test matches: ${words.join(' ')}`);
  process.exit(1);
}

// The parser tests open Chromium. Each test gets an empty data dir, so mikampus
// would not find the browser it installed in the usual one: point at it here.
const installed = path.join(defaultDataDir(process.platform, { ...process.env, MIKAMPUS_DATA_DIR: '' }), 'browsers');
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH || (existsSync(installed) ? installed : null);

const jobs = Math.max(1, Number(process.env.MIKAMPUS_TEST_JOBS) || Math.min(4, availableParallelism()));

async function run(name) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'mikampus-test-'));
  const started = Date.now();
  let output = '';
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, name)], {
      cwd: path.dirname(dir),
      // The overrides are emptied so a shell that points at the student's real
      // database or credentials cannot leak them into a test.
      env: {
        ...process.env,
        MIKAMPUS_DATA_DIR: dataDir,
        MIKAMPUS_DB: '',
        MIKAMPUS_BACKUP_DIR: '',
        MIKAMPUS_RUNTIME_DIR: '',
        MIKAMPUS_CREDENTIALS_FILE: '',
        MIKAMPUS_KEYCHAIN: 'off',
        ...(browsers ? { PLAYWRIGHT_BROWSERS_PATH: browsers } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => {
      output += error.stack;
      resolve(1);
    });
    child.on('close', (exitCode) => resolve(exitCode ?? 1));
  });
  await rm(dataDir, { recursive: true, force: true });
  return { name, code, output: output.trimEnd(), seconds: (Date.now() - started) / 1000 };
}

const queue = [...files];
const failed = [];
const started = Date.now();

async function worker() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const result = await run(name);
    console.log(`── ${name} (${result.seconds.toFixed(1)} s)${result.code === 0 ? '' : ` FAILED, exit ${result.code}`}`);
    if (result.output) console.log(result.output);
    if (result.code !== 0) failed.push(name);
  }
}

await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker));

const seconds = ((Date.now() - started) / 1000).toFixed(0);
if (failed.length > 0) {
  console.error(`\n✗ ${failed.length} of ${files.length} failed in ${seconds} s: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`\n✓ ${files.length} test files passed in ${seconds} s`);

// A second `npm start` while the agent is confirming a send: the lock goes
// first, so it leaves without touching the review that is out.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-lock-'));
// Its own data dir, no credential, a sealed portal and a port nobody uses.
Object.assign(process.env, {
  MIKAMPUS_DATA_DIR: dir,
  MIKAMPUS_DB: path.join(dir, 'test.db'),
  MIKAMPUS_RUNTIME_DIR: path.join(dir, 'runtime'),
  MIKAMPUS_CREDENTIALS_FILE: path.join(dir, 'credenciales.env'),
  MIKAMPUS_KEYCHAIN: 'off',
  MIKAMPUS_SILENT: '1',
  MIKAMPUS_PORTAL_SEALED: '1',
  PORT: '0',
});

try {
  const { db } = await import('../src/db.js');
  const { lockPath } = await import('../src/runtime.js');
  db.prepare(
    `INSERT INTO panel_enrollment_review (id, user_id, kind, origin, state, term, items, digest, created_at, expires_at)
     VALUES ('en-curso', 1, 'enroll', 'student', 'sending', '3020', '[]', 'x', 0, 0)`
  ).run();
  // This process plays the agent that is already running.
  await mkdir(path.dirname(lockPath), { recursive: true });
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, port: 1 }));

  const child = spawn(process.execPath, ['src/server.js'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const timer = setTimeout(() => child.kill(), 20_000);
  const code = await new Promise((resolve) => child.on('close', resolve));
  clearTimeout(timer);

  assert.equal(code, 1, output);
  assert.match(output, /Ya existe un agente/);
  assert.equal(db.prepare("SELECT state FROM panel_enrollment_review WHERE id = 'en-curso'").get().state, 'sending', 'the send of the other process is its own');
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ un segundo arranque sale antes de tocar un envío en curso');

// A task worktree must never migrate the student's real database. On 21 Dec
// 2026 one `node -e "import('./src/syncOrchestrator.js')"` from a worktree took
// the owner's live database to a schema the installed MCP refused to read.
//
// HOME is a temp folder, so "the real database" here is an invented one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mikampus-worktree-'));
const home = path.join(dir, 'home');
const worktree = path.join(dir, 'worktree');
const checkout = path.join(dir, 'checkout');
fs.mkdirSync(home);
fs.mkdirSync(worktree);
fs.mkdirSync(path.join(checkout, '.git'), { recursive: true });
fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: /somewhere/.git/worktrees/x\n');

function openFrom(resourceDir, extra = {}) {
  const env = { PATH: process.env.PATH, HOME: home, APPDATA: path.join(home, 'AppData'), MIKAMPUS_RESOURCE_DIR: resourceDir, MIKAMPUS_KEYCHAIN: 'off', ...extra };
  return spawnSync(process.execPath, ['-e', `import(${JSON.stringify(path.join(root, 'src/db.js'))})`], { env, encoding: 'utf8' });
}

try {
  // The main checkout creates and migrates it: that is the installed app.
  const first = openFrom(checkout);
  assert.equal(first.status, 0, first.stderr);
  const file = fs.readdirSync(home, { recursive: true }).map((name) => path.join(home, name)).find((name) => name.endsWith('mikampus.db'));
  assert.ok(file, 'the invented real database lives under the temp HOME');
  const versionOf = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    db.close();
    return version;
  };
  const latest = versionOf();

  // At the same schema a worktree may open it: nothing would change.
  assert.equal(openFrom(worktree).status, 0);

  const db = new DatabaseSync(file);
  db.exec(`PRAGMA user_version = ${latest - 1}`);
  db.close();
  const refused = openFrom(worktree);
  assert.notEqual(refused.status, 0, 'a worktree with a newer schema stops');
  assert.match(refused.stderr, /MIKAMPUS_DATA_DIR/, 'and the message names the fix');
  assert.equal(versionOf(), latest - 1, 'the database keeps its schema');
  assert.equal(fs.existsSync(path.join(path.dirname(file), 'backups')), false, 'and no backup was written');

  // With a data dir of its own the worktree works, and never sees the real one.
  assert.equal(openFrom(worktree, { MIKAMPUS_DATA_DIR: path.join(dir, 'own') }).status, 0);
  assert.equal(versionOf(), latest - 1);

  // The installed app still upgrades itself.
  assert.equal(openFrom(checkout).status, 0);
  assert.equal(versionOf(), latest);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('✓ a task worktree never migrates the real database');

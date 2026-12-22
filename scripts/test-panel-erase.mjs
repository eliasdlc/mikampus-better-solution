// What the Panel stores is personal: it leaves with a change of account, and
// only that person's rows leave.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-panel-erase-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_SILENT = '1';

const { db, clearPersonalData } = await import('../src/db.js');

try {
  for (const user of [1, 2]) {
    db.prepare('INSERT INTO panel_card_pref (user_id, card_key, hidden, updated_at) VALUES (?, ?, 1, 0)').run(user, 'notas');
    db.prepare('INSERT INTO panel_snapshot (user_id, subject_key, kind, value, label, read_at) VALUES (?, ?, ?, ?, ?, 0)').run(
      user, 'hold:X', 'hold', 'x', 'x'
    );
    db.prepare('INSERT INTO panel_change (user_id, kind, platform, subject_key, label, detected_at) VALUES (?, ?, ?, ?, ?, 0)').run(
      user, 'hold_added', 'micampus', 'hold:X', 'x'
    );
    db.prepare('INSERT INTO panel_focus (user_id, task_key, title, started_at) VALUES (?, ?, ?, 0)').run(user, 'event:1', 'x');
    db.prepare('INSERT INTO panel_change_seen (user_id, change_key, seen_at) VALUES (?, ?, 0)').run(user, 'panel:1');
    db.prepare(
      "INSERT INTO panel_enrollment_review (id, user_id, kind, origin, state, term, items, digest, created_at, expires_at) VALUES (?, ?, 'enroll', 'student', 'open', '3020', '[]', 'x', 0, 0)"
    ).run(`r${user}`, user);
  }

  // From the schema, not from a list: a new panel_* table that is not erased
  // turns this red.
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'panel\\_%' ESCAPE '\\' ORDER BY name")
    .all()
    .map((row) => row.name);
  const rows = (user) =>
    tables.filter((table) => db.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).get(user).n > 0);
  assert.deepEqual(rows(1), tables, 'every panel_* table has a row to erase: add one here for a new table');

  clearPersonalData(1);
  assert.deepEqual(rows(1), [], 'no panel_* row survives a change of account: add the table to PERSONAL_TABLES in src/db.js');
  assert.deepEqual(rows(2), tables, 'and the other person keeps theirs');
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ what the Panel stores is erased with the rest of the personal data');

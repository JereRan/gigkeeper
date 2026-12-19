import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { checkBackup, createBackup, restoreBackup } from "../src/backup.ts";
import { readBackupDirectory, readDatabasePath } from "../src/config.ts";
import { openLedger } from "../src/database.ts";

const creator = "123456789012345678";

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "gigkeeper-maintenance-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, db: join(directory, "state", "gigkeeper.sqlite"), backups: join(directory, "snapshots") };
}

function createGig(ledger, name) {
  return ledger.create({ band_slug: "seidur", name }, creator);
}

function readNames(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("SELECT name FROM gigs ORDER BY id").all().map(({ name }) => name);
  } finally {
    db.close();
  }
}

test("resolves configurable paths, creates nested directories and reopens existing data", (t) => {
  const { db, backups } = fixture(t);
  const previous = process.env.GIGKEEPER_DB_PATH;
  delete process.env.GIGKEEPER_DB_PATH;
  try {
    assert.equal(readDatabasePath(), resolve("data/gigkeeper.sqlite"));
  } finally {
    if (previous !== undefined) process.env.GIGKEEPER_DB_PATH = previous;
  }
  assert.equal(readDatabasePath(db), db);
  assert.equal(readDatabasePath("data/elsewhere.sqlite"), resolve("data/elsewhere.sqlite"));
  assert.equal(readBackupDirectory(backups), backups);
  const first = openLedger(db);
  const gig = createGig(first.ledger, "Keep this booking");
  first.close();
  const second = openLedger(db);
  try {
    assert.deepEqual(second.ledger.get(gig.id), gig);
  } finally {
    second.close();
  }
});

test("backs up an open WAL ledger, checks integrity and never overwrites an existing backup", async (t) => {
  const { db, backups } = fixture(t);
  const session = openLedger(db);
  const writer = new DatabaseSync(db);
  try {
    writer.exec("PRAGMA journal_mode = WAL");
    const saved = createGig(session.ledger, "Existing booking");
    writer.exec("BEGIN IMMEDIATE");
    writer.prepare("UPDATE gigs SET name = ? WHERE id = ?").run("Uncommitted", saved.id);
    const now = new Date("2027-01-02T03:04:05.321Z");
    const file = await createBackup(db, backups, now);
    assert.equal(file, join(backups, "gigkeeper-2027-01-02T03-04-05-321Z.sqlite"));
    checkBackup(file);
    assert.deepEqual(readNames(file), ["Existing booking"]);
    writer.exec("COMMIT");
    await assert.rejects(createBackup(db, backups, now), /publish backup.*EEXIST/);
    assert.deepEqual(readNames(file), ["Existing booking"]);
    assert.deepEqual(readdirSync(backups), ["gigkeeper-2027-01-02T03-04-05-321Z.sqlite"]);
  } finally {
    writer.close();
    session.close();
  }
});

test("restore requires confirmation and a closed ledger, preserves the current database, and can bootstrap an empty target", async (t) => {
  const { directory, db, backups } = fixture(t);
  const session = openLedger(db);
  let file;
  try {
    createGig(session.ledger, "Before backup");
    file = await createBackup(db, backups);
    createGig(session.ledger, "After backup");
    await assert.rejects(restoreBackup(file, db, backups, false), /confirm-stopped/);
    await assert.rejects(restoreBackup(file, db, backups, true), /Database is in use.*Stop the bot/);
    assert.deepEqual(readNames(db), ["Before backup", "After backup"]);
  } finally {
    session.close();
  }

  const restored = await restoreBackup(file, db, backups, true);
  assert.deepEqual(readNames(db), ["Before backup"]);
  checkBackup(restored.previous);
  assert.deepEqual(readNames(restored.previous), ["Before backup", "After backup"]);

  const fresh = join(directory, "new", "gigkeeper.sqlite");
  const migrated = await restoreBackup(file, fresh, backups, true);
  assert.equal(migrated.previous, undefined);
  assert.deepEqual(readNames(fresh), ["Before backup"]);
});

test("rejects inaccessible paths, invalid backups and unsafe restore targets without modifying the ledger", async (t) => {
  const { directory, db, backups } = fixture(t);
  assert.throws(() => readDatabasePath(" "), /GIGKEEPER_DB_PATH/);
  assert.throws(() => readDatabasePath(":memory:"), /GIGKEEPER_DB_PATH/);
  assert.throws(() => readBackupDirectory(" "), /GIGKEEPER_BACKUP_DIR/);
  const blocked = join(directory, "blocked");
  writeFileSync(blocked, "not a directory");
  assert.throws(() => openLedger(join(blocked, "database.sqlite")), /Could not open database/);
  await assert.rejects(createBackup(db, backups), /Could not back up database/);
  const session = openLedger(db);
  createGig(session.ledger, "Unaffected");
  session.close();
  await assert.rejects(createBackup(db, blocked), /Could not back up database/);
  await assert.rejects(createBackup(directory, backups), /Expected a SQLite file/);
  const file = await createBackup(db, backups);
  const original = readFileSync(db);

  const invalid = join(directory, "invalid.sqlite");
  writeFileSync(invalid, "bogus SQLite data");
  assert.throws(() => checkBackup(invalid), /validate a GigKeeper SQLite backup/);
  await assert.rejects(restoreBackup(invalid, db, backups, true), /validate a GigKeeper SQLite backup/);
  const unrelated = join(directory, "unrelated.sqlite");
  const other = new DatabaseSync(unrelated);
  other.exec("CREATE TABLE unrelated (id INTEGER)");
  other.close();
  assert.throws(() => checkBackup(unrelated), /validate a GigKeeper SQLite backup/);
  await assert.rejects(restoreBackup(db, db, backups, true), /separate from the active database/);
  await assert.rejects(restoreBackup(file, db, blocked, true), /Could not restore database/);
  assert.deepEqual(readFileSync(db), original);

  const folder = join(directory, "folder");
  mkdirSync(folder);
  await assert.rejects(restoreBackup(file, folder, backups, true), /Expected a SQLite file/);
  writeFileSync(`${db}-wal`, "leftover WAL");
  await assert.rejects(restoreBackup(file, db, backups, true), /sidecar/);
  assert.deepEqual(readFileSync(db), original);
});

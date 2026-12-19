import {
  chmodSync, closeSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, renameSync, rmSync, statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { databaseFile, DatabaseError, fileError, lockDatabase } from "./database.ts";

function requireFile(path: string): void {
  if (!statSync(path).isFile()) throw new DatabaseError(`Expected a SQLite file at ${JSON.stringify(path)}.`);
}

function exists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

function requireNoSidecars(path: string): void {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (exists(path + suffix)) {
      throw new DatabaseError(`SQLite sidecar found at ${JSON.stringify(path + suffix)}. Close other SQLite tools and resolve recovery before restoring.`);
    }
  }
}

export function checkBackup(path: string): void {
  try {
    requireFile(path);
    requireNoSidecars(path);
    // Header bytes 18–19 identify WAL format. Reject it before SQLite opens and creates sidecars.
    const fd = openSync(path, "r");
    try {
      const versions = Buffer.alloc(2);
      readSync(fd, versions, 0, versions.length, 18);
      if (versions.includes(2)) {
        throw new DatabaseError(`Expected a standalone backup at ${JSON.stringify(path)}. Create it with db:backup.`);
      }
    } finally {
      closeSync(fd);
    }
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const result = db.prepare("PRAGMA integrity_check").all();
      if (result.length !== 1 || result[0].integrity_check !== "ok") {
        throw new DatabaseError(`SQLite integrity check failed for ${JSON.stringify(path)}.`);
      }
      if (db.prepare("PRAGMA foreign_key_check").get()) {
        throw new DatabaseError(`SQLite foreign key check failed for ${JSON.stringify(path)}.`);
      }
      db.prepare("SELECT id, name, slug FROM bands LIMIT 0").all();
      db.prepare(`
        SELECT id, band_id, name, status, start_date, end_date, approximate_date, country,
          city, venue, travel_start, travel_end, notes, created_by, created_at, updated_at
        FROM gigs LIMIT 0
      `).all();
    } finally {
      db.close();
    }
  } catch (error) {
    throw error instanceof DatabaseError ? error :
      fileError("Could not validate a GigKeeper SQLite backup at", path, error);
  }
}

async function snapshot(source: string, destination: string): Promise<void> {
  requireFile(source);
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, destination);
  } finally {
    db.close();
  }
  chmodSync(destination, 0o600);
  const staged = new DatabaseSync(destination);
  try {
    if (staged.prepare("PRAGMA journal_mode = DELETE").get()?.journal_mode !== "delete") {
      throw new DatabaseError("Could not finalize the snapshot as a standalone SQLite file.");
    }
  } finally {
    staged.close();
  }
  checkBackup(destination);
}

async function publishBackup(source: string, directory: string, prefix: string, now: Date): Promise<string> {
  const destination = resolve(directory);
  const stamp = now.toISOString().replaceAll(":", "-").replace(".", "-");
  const output = join(destination, `${prefix}-${stamp}.sqlite`);
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(join(destination, ".gigkeeper-"));
  try {
    const staged = join(temporary, "snapshot.sqlite");
    await snapshot(source, staged);
    try {
      // Publish the verified snapshot atomically without replacing an existing name.
      linkSync(staged, output);
    } catch (error) {
      throw fileError("Could not publish backup at", output, error);
    }
    return output;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export async function createBackup(path: string, directory: string, now = new Date()): Promise<string> {
  let unlock: (() => void) | undefined;
  try {
    const file = databaseFile(path, false);
    requireFile(file);
    unlock = lockDatabase(file);
    return await publishBackup(file, directory, "gigkeeper", now);
  } catch (error) {
    throw error instanceof DatabaseError ? error :
      fileError(`Could not back up database ${JSON.stringify(path)} into`, directory, error);
  } finally {
    unlock?.();
  }
}

export async function restoreBackup(
  backupPath: string, path: string, directory: string, confirmedStopped: boolean,
): Promise<{ path: string; previous?: string }> {
  if (!confirmedStopped) {
    throw new DatabaseError("Stop GigKeeper and pass --confirm-stopped to restore.");
  }

  let unlock: (() => void) | undefined;
  let temporary: string | undefined;
  try {
    const source = databaseFile(backupPath, false);
    requireFile(source);
    const target = databaseFile(path, true);
    if (source === target) throw new DatabaseError("Choose a backup file separate from the active database.");
    unlock = lockDatabase(target, true);

    // A surviving WAL or journal belongs to the old file and must never be reused with its replacement.
    requireNoSidecars(target);
    checkBackup(source);
    if (exists(target)) {
      requireFile(target);
      if (statSync(target).nlink !== 1) {
        throw new DatabaseError("The restore target has multiple hard links. Use a single database file.");
      }
    }

    temporary = mkdtempSync(join(dirname(target), ".gigkeeper-restore-"));
    const staged = join(temporary, "restore.sqlite");
    await snapshot(source, staged);
    const previous = exists(target)
      ? await publishBackup(target, directory, "gigkeeper-before-restore", new Date())
      : undefined;
    renameSync(staged, target);
    return { path: target, previous };
  } catch (error) {
    throw error instanceof DatabaseError ? error : fileError("Could not restore database at", path, error);
  } finally {
    try {
      if (temporary) rmSync(temporary, { recursive: true, force: true });
    } finally {
      unlock?.();
    }
  }
}

import { lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Ledger } from "./ledger.ts";

export class DatabaseError extends Error {}

export function fileError(context: string, path: string, cause: unknown): DatabaseError {
  const code = cause instanceof Error && "code" in cause ? ` (${cause.code})` : "";
  return new DatabaseError(`${context} ${JSON.stringify(path)}${code}.`, { cause });
}

export function databaseFile(path: string, createParent: boolean): string {
  const absolute = resolve(path);
  const parent = dirname(absolute);
  if (createParent) mkdirSync(parent, { recursive: true, mode: 0o700 });
  try {
    return realpathSync(absolute);
  } catch (error) {
    if (!createParent || !(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    if (lstatSync(absolute, { throwIfNoEntry: false })) throw error;
    return join(realpathSync(parent), basename(absolute));
  }
}

// Keep this independent of the ledger file so restore can atomically replace that file.
// SQLite releases both shared and exclusive locks if a process exits unexpectedly.
export function lockDatabase(path: string, exclusive = false): () => void {
  const lockPath = `${path}.lock.sqlite`;
  let gate: DatabaseSync | undefined;
  try {
    gate = new DatabaseSync(lockPath);
    if (exclusive) {
      gate.exec("BEGIN EXCLUSIVE");
    } else {
      gate.exec("BEGIN");
      gate.prepare("SELECT count(*) FROM sqlite_schema").get();
    }
    const connection = gate;
    return () => connection.close();
  } catch (error) {
    gate?.close();
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      const message = exclusive ? "Stop the bot and wait for any registration or backup to finish." :
        "Wait for the restore to finish.";
      throw new DatabaseError(`Database is in use at ${JSON.stringify(path)}. ${message}`, { cause: error });
    }
    throw fileError("Could not lock database at", path, error);
  }
}

export function openLedger(path: string): { ledger: Ledger; close: () => void } {
  let unlock: (() => void) | undefined;
  try {
    const file = databaseFile(path, true);
    if (statSync(file, { throwIfNoEntry: false })?.isFile() === false) {
      throw new DatabaseError(`Expected a SQLite file at ${JSON.stringify(path)}.`);
    }
    unlock = lockDatabase(file);
    const release = unlock;
    const ledger = new Ledger(file);
    return {
      ledger,
      close: () => {
        try {
          ledger.close();
        } finally {
          release();
        }
      },
    };
  } catch (error) {
    unlock?.();
    throw error instanceof DatabaseError ? error : fileError("Could not open database at", path, error);
  }
}

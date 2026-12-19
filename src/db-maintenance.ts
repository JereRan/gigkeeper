import { resolve } from "node:path";
import { checkBackup, createBackup, restoreBackup } from "./backup.ts";
import { ConfigurationError, readBackupDirectory, readDatabasePath } from "./config.ts";
import { logError } from "./logging.ts";

async function main(): Promise<void> {
  const [command, file, confirmation, ...extra] = process.argv.slice(2);
  if (command === "backup" && file === undefined) {
    const path = await createBackup(readDatabasePath(), readBackupDirectory());
    console.info(`[GigKeeper] Verified backup saved to ${JSON.stringify(path)}.`);
  } else if (command === "check" && file && confirmation === undefined) {
    checkBackup(resolve(file));
    console.info(`[GigKeeper] Backup passed SQLite integrity and foreign key checks at ${JSON.stringify(resolve(file))}.`);
  } else if (command === "restore" && file && extra.length === 0) {
    const result = await restoreBackup(
      resolve(file), readDatabasePath(), readBackupDirectory(), confirmation === "--confirm-stopped",
    );
    if (result.previous) console.info(`[GigKeeper] Previous database backed up to ${JSON.stringify(result.previous)}.`);
    console.info(`[GigKeeper] Restored and verified database at ${JSON.stringify(result.path)}.`);
  } else {
    throw new ConfigurationError("Use db:backup, db:check -- <backup-file>, or db:restore -- <backup-file> --confirm-stopped.");
  }
}

void main().catch((error: unknown) => {
  logError("Database maintenance failed", error);
  process.exitCode = 1;
});

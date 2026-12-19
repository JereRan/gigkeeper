import { resolve } from "node:path";

export class ConfigurationError extends Error {}

function readPath(name: string, value: string | undefined, fallback: string): string {
  const path = value === undefined ? fallback : value.trim();
  if (!path || path === ":memory:" || path.includes("\0")) {
    throw new ConfigurationError(`Set ${name} to a valid filesystem path or leave it unset to use the default.`);
  }
  return resolve(path);
}

export function readDatabasePath(value = process.env.GIGKEEPER_DB_PATH): string {
  return readPath("GIGKEEPER_DB_PATH", value, "data/gigkeeper.sqlite");
}

export function readBackupDirectory(value = process.env.GIGKEEPER_BACKUP_DIR): string {
  return readPath("GIGKEEPER_BACKUP_DIR", value, "backups");
}

export function isDiscordId(value: string): boolean {
  return /^[1-9]\d{16,19}$/.test(value) && BigInt(value) <= 2n ** 64n - 1n;
}

export function readAdminIds(value = process.env.GIGKEEPER_ADMIN_IDS): ReadonlySet<string> {
  const ids = value?.split(",").map((id) => id.trim());
  if (!ids?.length || ids.some((id) => !isDiscordId(id))) {
    throw new ConfigurationError("Set GIGKEEPER_ADMIN_IDS to a comma-separated list of valid Discord user IDs.");
  }
  return new Set(ids);
}

export function readBotToken(): string {
  const token = process.env.DISCORD_TOKEN?.trim();
  if (!token || token === "your-bot-token") {
    throw new ConfigurationError(
      "Set DISCORD_TOKEN to the bot token from the Discord Developer Portal.",
    );
  }

  return token;
}

export function readDiscordId(
  name: "DISCORD_APPLICATION_ID" | "DISCORD_GUILD_ID",
): string {
  const value = process.env[name]?.trim();
  if (!value || !isDiscordId(value)) {
    throw new ConfigurationError(`Set ${name} to a valid numeric Discord ID.`);
  }

  return value;
}

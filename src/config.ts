export class ConfigurationError extends Error {}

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

export class ConfigurationError extends Error {}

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
  if (!value || !/^[1-9]\d{16,19}$/.test(value) || BigInt(value) > 2n ** 64n - 1n) {
    throw new ConfigurationError(`Set ${name} to a valid numeric Discord ID.`);
  }

  return value;
}

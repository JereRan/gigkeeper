import { REST, Routes } from "discord.js";
import { pingCommand } from "./commands.ts";
import { readBotToken, readDiscordId } from "./config.ts";
import { logError } from "./logging.ts";

async function register(): Promise<void> {
  const token = readBotToken();
  const applicationId = readDiscordId("DISCORD_APPLICATION_ID");
  const guildId = readDiscordId("DISCORD_GUILD_ID");
  const rest = new REST({ version: "10" }).setToken(token);

  await rest.put(Routes.applicationGuildCommands(applicationId, guildId), {
    body: [pingCommand.toJSON()],
  });
  console.info(`[GigKeeper] Registered /ping in guild ${guildId}.`);
}

void register().catch((error: unknown) => {
  logError("Guild command registration failed", error);
  process.exitCode = 1;
});

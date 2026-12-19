import { REST } from "discord.js";
import { Access } from "./access.ts";
import { readAdminIds, readBotToken, readDatabasePath, readDiscordId } from "./config.ts";
import { openLedger } from "./database.ts";
import { logError } from "./logging.ts";
import { replaceGuildCommands } from "./registration.ts";

async function register(): Promise<void> {
  const token = readBotToken();
  const applicationId = readDiscordId("DISCORD_APPLICATION_ID");
  const headquarters = readDiscordId("DISCORD_GUILD_ID");
  const admins = readAdminIds();
  const rest = new REST({ version: "10" }).setToken(token);
  const { ledger, close } = openLedger(readDatabasePath());

  try {
    new Access(ledger, headquarters, admins);
    for (const server of ledger.servers()) {
      if (!server.active) continue;
      try {
        const mode = server.guild_id === headquarters ? "headquarters" : "regular";
        await replaceGuildCommands(rest, applicationId, server.guild_id, mode);
        console.info(`[GigKeeper] Registered ${mode} commands in guild ${server.guild_id}.`);
      } catch (error) {
        logError(`Command registration failed for guild ${server.guild_id}`, error);
        process.exitCode = 1;
      }
    }
  } finally {
    close();
  }
}

void register().catch((error: unknown) => {
  logError("Guild command registration failed", error);
  process.exitCode = 1;
});

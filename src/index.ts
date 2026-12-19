import { Client, Events, GatewayIntentBits } from "discord.js";
import { Access } from "./access.ts";
import { AdminInteractions } from "./admin-interactions.ts";
import { adminCommand, pingCommand, pingReply } from "./commands.ts";
import { readAdminIds, readBotToken, readDiscordId } from "./config.ts";
import { handleGigInteraction } from "./gig-interactions.ts";
import { privateReply } from "./gig-views.ts";
import { Ledger } from "./ledger.ts";
import { logError } from "./logging.ts";
import { replaceGuildCommands } from "./registration.ts";

async function main(): Promise<void> {
  const token = readBotToken();
  const headquarters = readDiscordId("DISCORD_GUILD_ID");
  const admins = readAdminIds();
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const ledger = new Ledger("data/gigkeeper.sqlite");
  const access = new Access(ledger, headquarters, admins);
  const admin = new AdminInteractions(ledger, access, {
    guildName: async (id) => (await client.guilds.fetch({ guild: id, force: true })).name,
    replaceCommands: (applicationId, id, mode) => replaceGuildCommands(client.rest, applicationId, id, mode),
    displayName: (id) => client.guilds.cache.get(headquarters)?.members.cache.get(id)?.displayName ??
      client.users.cache.get(id)?.displayName,
    hasGuild: (id) => client.guilds.cache.get(id)?.available === true,
  });
  console.info("[GigKeeper] Ledger ready at data/gigkeeper.sqlite.");
  let shuttingDown = false;

  function shutdown(signal: NodeJS.Signals): void {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`[GigKeeper] Received ${signal}. Closing the Discord connection.`);
    void client.destroy().finally(() => ledger.close()).catch((error: unknown) => {
      logError("Shutdown failed", error);
      process.exitCode = 1;
    });
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  client.once(Events.ClientReady, (readyClient) => {
    const guild = readyClient.guilds.cache.get(headquarters);
    if (guild?.available) {
      try {
        ledger.registerServer(headquarters, guild.name);
      } catch (error) {
        logError("Could not save the headquarters server name", error);
      }
    }
    console.info(`[GigKeeper] Ready as ${readyClient.user.tag}.`);
  });
  client.on(Events.Error, (error) => logError("Discord client error", error));
  client.on(Events.ShardError, (error, shardId) => {
    logError(`Discord Gateway error on shard ${shardId}`, error);
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (shuttingDown) return;
    if (interaction.isChatInputCommand() && interaction.commandName === pingCommand.name) {
      const registered = interaction.guildId !== null && ledger.server(interaction.guildId)?.active === 1;
      const response = registered ? pingReply : { content: "GigKeeper is only available in registered servers.", ...privateReply };
      void interaction.reply(response).catch((error: unknown) => logError("Could not respond to /ping", error));
      return;
    }

    const isAdminInteraction = (interaction.isChatInputCommand() && interaction.commandName === adminCommand.name) ||
      (interaction.isButton() && interaction.customId.startsWith("admin:"));
    const response = isAdminInteraction
      ? admin.handle(interaction)
      : handleGigInteraction(interaction, ledger, access);
    void response.catch((error: unknown) => {
      logError("Could not respond to Discord interaction", error);
    });
  });

  console.info("[GigKeeper] Connecting to Discord.");
  try {
    await client.login(token);
  } catch (error) {
    if (shuttingDown) return;
    try {
      await client.destroy();
    } finally {
      ledger.close();
    }
    throw error;
  }
}

void main().catch((error: unknown) => {
  logError("Startup failed", error);
  process.exitCode = 1;
});

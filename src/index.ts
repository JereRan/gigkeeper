import { Client, Events, GatewayIntentBits } from "discord.js";
import type { Interaction } from "discord.js";
import { Access } from "./access.ts";
import { AdminInteractions } from "./admin-interactions.ts";
import { adminCommand, pingCommand, pingReply } from "./commands.ts";
import { readAdminIds, readBotToken, readDatabasePath, readDiscordId } from "./config.ts";
import { openLedger } from "./database.ts";
import { handleGigInteraction } from "./gig-interactions.ts";
import { privateReply } from "./gig-views.ts";
import { logError } from "./logging.ts";
import { replaceGuildCommands } from "./registration.ts";

async function main(): Promise<void> {
  const token = readBotToken();
  const headquarters = readDiscordId("DISCORD_GUILD_ID");
  const admins = readAdminIds();
  const path = readDatabasePath();
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const { ledger, close } = openLedger(path);
  const active = new Set<Promise<void>>();
  const stop = Promise.withResolvers<void>();
  let stopping = false;

  function onSignal(signal: NodeJS.Signals): void {
    if (stopping) return;
    stopping = true;
    console.info(`[GigKeeper] Received ${signal}. Finishing active interactions.`);
    stop.resolve();
  }

  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    const access = new Access(ledger, headquarters, admins);
    const admin = new AdminInteractions(ledger, access, {
      guildName: async (id) => (await client.guilds.fetch({ guild: id, force: true })).name,
      replaceCommands: (applicationId, id, mode) => replaceGuildCommands(client.rest, applicationId, id, mode),
      displayName: (id) => client.guilds.cache.get(headquarters)?.members.cache.get(id)?.displayName ??
        client.users.cache.get(id)?.displayName,
      hasGuild: (id) => client.guilds.cache.get(id)?.available === true,
    });

    async function respond(interaction: Interaction): Promise<void> {
      if (interaction.isChatInputCommand() && interaction.commandName === pingCommand.name) {
        const registered = interaction.guildId !== null && ledger.server(interaction.guildId)?.active === 1;
        const response = registered ? pingReply : { content: "GigKeeper is only available in registered servers.", ...privateReply };
        await interaction.reply(response);
        return;
      }

      const isAdminInteraction = (interaction.isChatInputCommand() && interaction.commandName === adminCommand.name) ||
        (interaction.isButton() && interaction.customId.startsWith("admin:"));
      if (isAdminInteraction) await admin.handle(interaction);
      else await handleGigInteraction(interaction, ledger, access);
    }

    client.once(Events.ClientReady, (readyClient) => {
      if (stopping) return;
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
    client.on(Events.ShardError, (error, shardId) => logError(`Discord Gateway error on shard ${shardId}`, error));
    client.on(Events.InteractionCreate, (interaction) => {
      if (stopping) return;
      const work = respond(interaction).catch((error: unknown) => logError("Could not respond to Discord interaction", error));
      active.add(work);
      void work.finally(() => active.delete(work));
    });

    console.info(`[GigKeeper] Ledger ready at ${JSON.stringify(path)}. Connecting to Discord.`);
    await Promise.race([client.login(token), stop.promise]);
    await stop.promise;
  } finally {
    stopping = true;
    try {
      await Promise.allSettled(active);
      await client.destroy();
    } catch (error) {
      logError("Discord shutdown failed", error);
      process.exitCode = 1;
    } finally {
      try {
        close();
      } finally {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
      }
    }
  }
}

void main().catch((error: unknown) => {
  logError("Startup or shutdown failed", error);
  process.exitCode = 1;
});

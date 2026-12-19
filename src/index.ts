import { Client, Events, GatewayIntentBits } from "discord.js";
import { pingCommand, pingReply } from "./commands.ts";
import { readBotToken } from "./config.ts";
import { logError } from "./logging.ts";

async function main(): Promise<void> {
  const token = readBotToken();
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  let shuttingDown = false;

  function shutdown(signal: NodeJS.Signals): void {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`[GigKeeper] Received ${signal}. Closing the Discord connection.`);
    void client.destroy().catch((error: unknown) => {
      logError("Shutdown failed", error);
      process.exitCode = 1;
    });
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  client.once(Events.ClientReady, (readyClient) => {
    console.info(`[GigKeeper] Ready as ${readyClient.user.tag}.`);
  });
  client.on(Events.Error, (error) => logError("Discord client error", error));
  client.on(Events.ShardError, (error, shardId) => {
    logError(`Discord Gateway error on shard ${shardId}`, error);
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (shuttingDown || !interaction.isChatInputCommand() ||
      interaction.commandName !== pingCommand.name) return;

    void interaction.reply(pingReply).catch((error: unknown) => {
      logError("Could not respond to /ping", error);
    });
  });

  console.info("[GigKeeper] Connecting to Discord.");
  try {
    await client.login(token);
  } catch (error) {
    if (shuttingDown) return;
    await client.destroy();
    throw error;
  }
}

void main().catch((error: unknown) => {
  logError("Startup failed", error);
  process.exitCode = 1;
});

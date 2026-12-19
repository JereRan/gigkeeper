import { Routes } from "discord.js";
import type { REST } from "discord.js";
import { adminCommand, gigCommand, pingCommand } from "./commands.ts";

export function guildCommands(headquarters: boolean) {
  return (headquarters ? [pingCommand, gigCommand, adminCommand] : [pingCommand, gigCommand])
    .map((command) => command.toJSON());
}

export async function replaceGuildCommands(
  rest: REST, applicationId: string, guildId: string, mode: "headquarters" | "regular" | "remove",
): Promise<void> {
  await rest.put(Routes.applicationGuildCommands(applicationId, guildId), {
    body: mode === "remove" ? [] : guildCommands(mode === "headquarters"),
  });
}

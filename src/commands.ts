import { SlashCommandBuilder } from "discord.js";

export const pingCommand = new SlashCommandBuilder()
  .setName("ping")
  .setDescription("Check whether the Keeper is awake.");

export const pingReply = "The Keeper has awakened!";

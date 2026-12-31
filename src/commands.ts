import { SlashCommandBuilder } from "discord.js";
import { bands, isExactDateField, nameMax, optionalFields, optionalKeys, statusLabels, statuses } from "./gigs.ts";

const bandChoices = bands.map(({ name, slug }) => ({ name, value: slug }));

export const pingCommand = new SlashCommandBuilder()
  .setName("ping")
  .setDescription("Check whether the Keeper is awake.");

export const pingReply = "The Keeper has awakened!";

export const gigCommand = new SlashCommandBuilder()
  .setName("gig")
  .setDescription("Browse or maintain the gig ledger.")
  .addSubcommand((add) => {
    add.setName("add").setDescription("Add a gig to the ledger.")
      .addStringOption((input) => input.setName("band").setDescription("Select a band you can edit.")
        .setRequired(true).setAutocomplete(true).setMaxLength(20))
      .addStringOption((input) => input.setName("name").setDescription("Event name")
        .setRequired(true).setMaxLength(nameMax))
      .addStringOption((input) => input.setName("status").setDescription("Booking status (default: Unconfirmed)")
        .addChoices(statuses.map((status) => ({ name: statusLabels[status], value: status }))));
    for (const key of optionalKeys) {
      const { label, max } = optionalFields[key];
      add.addStringOption((input) => {
        input.setName(key);
        return isExactDateField(key)
          ? input.setDescription(`${label} (YYYY-MM-DD)`)
          : input.setDescription(label).setMaxLength(max);
      });
    }
    return add;
  })
  .addSubcommand((edit) => edit.setName("edit").setDescription("Edit an existing gig.")
    .addStringOption((input) => input.setName("gig").setDescription("Search by event, band or ID")
      .setRequired(true).setAutocomplete(true).setMaxLength(100)))
  .addSubcommand((remove) => remove.setName("remove").setDescription("Permanently remove a gig after confirmation.")
    .addStringOption((input) => input.setName("gig").setDescription("Search by event, band or ID")
      .setRequired(true).setAutocomplete(true).setMaxLength(100)))
  .addSubcommand((view) => view.setName("view").setDescription("View the full details of a gig from any band.")
    .addStringOption((input) => input.setName("gig").setDescription("Search by event, band or ID")
      .setRequired(true).setAutocomplete(true).setMaxLength(100)))
  .addSubcommand((all) => all.setName("all").setDescription("Show upcoming gigs for all bands."));

for (const band of bands) {
  gigCommand.addSubcommand((list) => list.setName(band.slug)
    .setDescription(`Show upcoming ${band.name} gigs.`));
}

gigCommand.addSubcommand((oispa) => oispa.setName("oispa").setDescription("Oispa kaljaa."));

export const adminCommand = new SlashCommandBuilder()
  .setName("admin").setDescription("Manage GigKeeper access from headquarters.")
  .addSubcommandGroup((group) => {
    group.setName("member").setDescription("Manage band memberships.");
    for (const action of ["add", "remove"]) {
      group.addSubcommand((command) => command.setName(action)
        .setDescription(action === "add" ? "Grant a band membership." : "Revoke a band membership after confirmation.")
        .addStringOption((input) => input.setName("band").setDescription("Band").setRequired(true).addChoices(bandChoices))
        .addUserOption((input) => input.setName("user").setDescription("Discord user"))
        .addStringOption((input) => input.setName("user-id").setDescription("Discord user ID if you cannot select the user")
          .setMaxLength(20)));
    }
    return group.addSubcommand((command) => command.setName("list").setDescription("List band members and global administrators.")
      .addStringOption((input) => input.setName("band").setDescription("Optional band filter").addChoices(bandChoices)));
  })
  .addSubcommandGroup((group) => {
    group.setName("server").setDescription("Manage registered Discord servers.");
    for (const action of ["add", "remove"]) {
      group.addSubcommand((command) => command.setName(action)
        .setDescription(action === "add" ? "Register a server where GigKeeper has been invited." : "Revoke server access after confirmation.")
        .addStringOption((input) => input.setName("server-id").setDescription("Discord server ID").setRequired(true)
          .setMaxLength(20)));
    }
    return group.addSubcommand((command) => command.setName("list").setDescription("List registered servers."));
  });

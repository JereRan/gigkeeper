import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown } from "discord.js";
import type { ButtonInteraction, ChatInputCommandInteraction, Interaction } from "discord.js";
import type { Access } from "./access.ts";
import { adminCommand } from "./commands.ts";
import { isDiscordId } from "./config.ts";
import { bands, isBandSlug, LedgerError } from "./gigs.ts";
import type { BandSlug } from "./gigs.ts";
import { noMentions, privateReply } from "./gig-views.ts";
import type { Ledger } from "./ledger.ts";
import { logError } from "./logging.ts";

export interface AdminDiscord {
  guildName(guildId: string): Promise<string>;
  replaceCommands(applicationId: string, guildId: string, mode: "regular" | "remove"): Promise<void>;
  displayName(userId: string): string | undefined;
  hasGuild(guildId: string): boolean;
}

const pageSize = 10;
const footer = "GigKeeper · The Three Houses";

function safeText(value: string): string {
  return escapeMarkdown(value.replace(/\s+/g, " ")).replaceAll("<", "‹").replaceAll(">", "›");
}

function notice(title: string, description: string) {
  return {
    embeds: [new EmbedBuilder().setTitle(title).setDescription(description).setFooter({ text: footer })],
    components: [],
    allowedMentions: noMentions,
  };
}

function confirmation(owner: string, action: string, title: string, description: string) {
  return {
    ...notice(title, description),
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`admin:${owner}:${action}`).setLabel("Confirm removal").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`admin:${owner}:cancel`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
    )],
  };
}

function bandName(band: BandSlug): string {
  return bands.find(({ slug }) => slug === band)!.name;
}

function userTarget(interaction: ChatInputCommandInteraction): string {
  const user = interaction.options.getUser("user");
  const manual = interaction.options.getString("user-id");
  if ((user === null) === (manual === null)) {
    throw new LedgerError("Select a Discord user or enter a user ID. Supply exactly one.");
  }
  const id = user?.id ?? manual?.trim();
  if (!id || !isDiscordId(id)) throw new LedgerError("Enter a valid Discord user ID.");
  return id;
}

export class AdminInteractions {
  private readonly ledger: Ledger;
  private readonly access: Access;
  private readonly discord: AdminDiscord;
  private readonly changingServers = new Set<string>();

  constructor(ledger: Ledger, access: Access, discord: AdminDiscord) {
    this.ledger = ledger;
    this.access = access;
    this.discord = discord;
  }

  async handle(interaction: Interaction): Promise<void> {
    const command = interaction.isChatInputCommand() && interaction.commandName === adminCommand.name;
    const button = interaction.isButton() && interaction.customId.startsWith("admin:");
    if (!command && !button) return;

    try {
      this.access.requireAdmin(interaction.guildId, interaction.user.id);
      if (command) await this.command(interaction);
      else if (button) await this.button(interaction);
    } catch (error) {
      if (!(error instanceof LedgerError)) logError("Administration request failed", error);
      const description = error instanceof LedgerError ? error.message : "The request failed. Check the current state before retrying.";
      const response = notice("💀 GigKeeper", description);
      if (interaction.deferred) await interaction.editReply(response);
      else if (!interaction.replied) await interaction.reply({ ...response, ...privateReply });
    }
  }

  private userLine(id: string): string {
    const name = this.discord.displayName(id);
    return name ? `${safeText(name)} · \`${id}\`` : `\`${id}\``;
  }

  private async command(interaction: ChatInputCommandInteraction): Promise<void> {
    const group = interaction.options.getSubcommandGroup(true);
    const action = interaction.options.getSubcommand(true);
    const owner = interaction.user.id;

    if (group === "member") {
      const band = interaction.options.getString("band");
      if (band !== null && !isBandSlug(band)) throw new LedgerError("Select a valid band.");
      if (action === "list") {
        await interaction.reply({ ...this.list("members", band ?? "all", 0, owner), ...privateReply });
        return;
      }
      if (band === null) throw new LedgerError("Select a band.");
      const user = userTarget(interaction);
      const label = `${this.userLine(user)} · ${bandName(band)}`;
      if (action === "add") {
        const added = this.ledger.addMember(band, user);
        const response = added
          ? notice("📜 Membership granted", label)
          : notice("📜 Already a band member", `${this.userLine(user)} is already a member of **${bandName(band)}**.`);
        await interaction.reply({ ...response, ...privateReply });
        return;
      }
      if (!this.ledger.memberBands(user).includes(band)) {
        await interaction.reply({ ...notice("📜 No membership to remove", label), ...privateReply });
        return;
      }
      await interaction.reply({
        ...confirmation(owner, `remove-member:${band}:${user}`, "📜 Revoke membership?", label),
        ...privateReply,
      });
      return;
    }

    if (action === "list") {
      await interaction.reply({ ...this.list("servers", "all", 0, owner), ...privateReply });
      return;
    }
    const guildId = interaction.options.getString("server-id", true).trim();
    if (!isDiscordId(guildId)) throw new LedgerError("Enter a valid Discord server ID.");
    if (action === "add") {
      await this.addServer(interaction, guildId);
      return;
    }
    const server = this.removableServer(guildId);
    await interaction.reply({
      ...confirmation(owner, `remove-server:${guildId}`, "🏰 Remove server access?",
        `${safeText(server.name)} · \`${guildId}\`\nGigKeeper will revoke access and remove its commands from this server.`),
      ...privateReply,
    });
  }

  private async button(interaction: ButtonInteraction): Promise<void> {
    const [, owner, action, target, argument, pageValue] = interaction.customId.split(":");
    if (owner !== interaction.user.id) throw new LedgerError("This control belongs to the administrator who opened it.");

    if (action === "cancel") {
      await interaction.update(notice("📜 Removal cancelled", "The requested removal was cancelled."));
    } else if (action === "list" && (target === "members" || target === "servers") &&
      (argument === "all" || isBandSlug(argument))) {
      const page = Number(pageValue);
      if (Number.isSafeInteger(page) && page >= 0) await interaction.update(this.list(target, argument, page, owner));
    } else if (action === "remove-member" && isBandSlug(target) && isDiscordId(argument ?? "")) {
      const removed = this.ledger.removeMember(target, argument);
      await interaction.update(notice(removed ? "📜 Membership revoked" : "📜 No membership to remove",
        `${this.userLine(argument)} · ${bandName(target)}`));
    } else if (action === "remove-server" && isDiscordId(target ?? "")) {
      await this.removeServer(interaction, target);
    }
  }

  private removableServer(guildId: string) {
    if (guildId === this.access.headquarters) throw new LedgerError("Headquarters cannot be removed.");
    const server = this.ledger.server(guildId);
    if (!server) throw new LedgerError("That server is already unregistered.");
    return server;
  }

  private async addServer(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
    if (this.ledger.server(guildId)?.active) {
      await interaction.reply({ ...notice("🏰 Server already registered", `Server ID \`${guildId}\`.`), ...privateReply });
      return;
    }
    await this.changeServer(guildId, async () => {
      await interaction.deferReply(privateReply);
      let name: string;
      try {
        name = await this.discord.guildName(guildId);
      } catch (error) {
        logError("Could not verify access to a Discord server", error);
        throw new LedgerError("Could not verify access. Check the server ID and that GigKeeper is installed there, then retry.");
      }
      try {
        await this.discord.replaceCommands(interaction.applicationId, guildId, "regular");
      } catch (error) {
        logError("Could not register guild commands", error);
        throw new LedgerError("Discord command registration failed. Ledger access is still disabled. Retry server registration.");
      }
      this.ledger.registerServer(guildId, name);
      await interaction.editReply(notice("🏰 Server registered", `${safeText(name)} · \`${guildId}\``));
    });
  }

  private async removeServer(interaction: ButtonInteraction, guildId: string): Promise<void> {
    const server = this.removableServer(guildId);
    await this.changeServer(guildId, async () => {
      await interaction.deferUpdate();
      this.ledger.disableServer(guildId);
      try {
        await this.discord.replaceCommands(interaction.applicationId, guildId, "remove");
      } catch (error) {
        logError("Could not clean up removed guild commands", error);
        throw new LedgerError("Ledger access has been revoked. Discord command cleanup failed. Run server remove again to retry.");
      }
      this.ledger.finishServerRemoval(guildId);
      await interaction.editReply(notice("🏰 Server removed", `${safeText(server.name)} · \`${guildId}\``));
    });
  }

  private async changeServer(guildId: string, change: () => Promise<void>): Promise<void> {
    if (this.changingServers.has(guildId)) throw new LedgerError("A change for that server is in progress. Try again shortly.");
    this.changingServers.add(guildId);
    try {
      await change();
    } finally {
      this.changingServers.delete(guildId);
    }
  }

  private list(kind: "members" | "servers", band: BandSlug | "all", requestedPage: number, owner: string) {
    const entries: { group: string; value: string }[] = [];
    if (kind === "members") {
      for (const id of this.access.admins) entries.push({ group: "👑 Global administrators", value: this.userLine(id) });
      for (const { slug, name } of bands) {
        if (band !== "all" && band !== slug) continue;
        const members = this.ledger.members(slug);
        for (const id of members) entries.push({ group: name, value: this.userLine(id) });
        if (!members.length) entries.push({ group: name, value: "No band members" });
      }
    } else {
      const servers = this.ledger.servers();
      const headquarters = servers.find(({ guild_id }) => guild_id === this.access.headquarters);
      const ordered = headquarters ? [headquarters, ...servers.filter((server) => server !== headquarters)] : servers;
      for (const server of ordered) {
        const group = !server.active ? "Access revoked · Command cleanup pending" :
          server === headquarters ? "🏰 Headquarters" : "Registered servers";
        const availability = this.discord.hasGuild(server.guild_id) ? "Bot connected" : "Bot access unverified";
        entries.push({ group, value: `${safeText(server.name)} · \`${server.guild_id}\` · ${availability}` });
      }
    }

    const pages = Math.max(1, Math.ceil(entries.length / pageSize));
    const page = Math.min(requestedPage, pages - 1);
    const lines: string[] = [];
    let group: string | undefined;
    for (const entry of entries.slice(page * pageSize, (page + 1) * pageSize)) {
      if (entry.group !== group) {
        lines.push(`${lines.length ? "\n" : ""}**${entry.group}**`);
        group = entry.group;
      }
      lines.push(entry.value);
    }
    const response = notice(kind === "members" ? "📜 The Three Houses" : "🏰 GigKeeper servers",
      lines.join("\n") || "No entries.");
    if (pages === 1) return response;

    response.embeds[0].setFooter({ text: `${footer} · Page ${page + 1} of ${pages}` });
    const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`admin:${owner}:list:${kind}:${band}:${page - 1}`)
        .setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId(`admin:${owner}:list:${kind}:${band}:${page + 1}`)
        .setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(page === pages - 1),
    );
    return { ...response, components: [controls] };
  }
}

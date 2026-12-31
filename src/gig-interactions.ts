import fs from "node:fs/promises";
import { PermissionFlagsBits } from "discord.js";
import type { ChatInputCommandInteraction, Interaction, ModalSubmitInteraction } from "discord.js";
import type { Access } from "./access.ts";
import { gigCommand } from "./commands.ts";
import {
  bands, dateKeys, isBandSlug, isExactDateField, LedgerError, locationKeys, optionalKeys,
} from "./gigs.ts";
import type { GigChanges, GigStatus } from "./gigs.ts";
import {
  editModal, editSections, editView, gigEmbed, noMentions, privateReply, removeView, scheduleView,
} from "./gig-views.ts";
import type { EditSection, Schedule } from "./gig-views.ts";
import type { Ledger } from "./ledger.ts";
import { logError } from "./logging.ts";

const missing = "That gig is no longer in the ledger.";

function isSchedule(value: string): value is Schedule {
  return value === "all" || isBandSlug(value);
}

function isEditSection(value: string): value is EditSection {
  return editSections.some((section) => section === value);
}

async function handleCommand(interaction: ChatInputCommandInteraction, ledger: Ledger, access: Access): Promise<void> {
  const subcommand = interaction.options.getSubcommand(true);
  const owner = interaction.user.id;

  if (subcommand === "oispa") {
    const permissionError = "I need Attach Files permission in this channel to post the image.";
    if (!interaction.appPermissions?.has(PermissionFlagsBits.AttachFiles)) {
      throw new LedgerError(permissionError);
    }

    const name = "OISPAKALJAA.webp";
    const attachment = await fs.readFile(new URL(`../assets/${name}`, import.meta.url)).catch(() => {
      throw new LedgerError("The image is unavailable. Please let a GigKeeper administrator know.");
    });
    try {
      await interaction.reply({ files: [{ attachment, name }] });
    } catch (error) {
      // Channel permissions can change after Discord creates the interaction.
      if (error instanceof Error && "code" in error && error.code === 50013) {
        throw new LedgerError(permissionError);
      }
      throw error;
    }
    return;
  }

  if (subcommand === "add") {
    const details = Object.fromEntries(optionalKeys.map((key) => [key, interaction.options.getString(key)]));
    const band = interaction.options.getString("band", true);
    if (!isBandSlug(band)) throw new LedgerError("Choose a band from the suggestions.");
    access.requireWrite(interaction.guildId, owner, band);
    const gig = ledger.create({
      ...details,
      band_slug: band,
      name: interaction.options.getString("name", true),
      status: (interaction.options.getString("status") ?? undefined) as GigStatus | undefined,
    }, owner);
    await interaction.reply({ ...editView(gig, owner, "Inscribed into the ledger."), ...privateReply });
    return;
  }

  if (subcommand === "edit" || subcommand === "remove" || subcommand === "view") {
    const selection = interaction.options.getString("gig", true).trim().replace(/^#/, "");
    const id = Number(selection);
    if (!/^\d+$/.test(selection) || !Number.isSafeInteger(id) || id < 1) {
      throw new LedgerError("Choose a gig from the suggestions or enter its numeric ID.");
    }
    const gig = ledger.get(id);
    if (!gig) throw new LedgerError(missing);
    if (subcommand === "view") {
      await interaction.reply({ embeds: [gigEmbed(gig)], ...privateReply });
      return;
    }
    access.requireWrite(interaction.guildId, owner, gig.band_slug);
    const view = subcommand === "edit" ? editView(gig, owner, "Choose which details to edit.") : removeView(gig, owner);
    await interaction.reply({ ...view, ...privateReply });
    return;
  }

  if (isSchedule(subcommand)) {
    await interaction.reply({ ...scheduleView(ledger, subcommand, 0, owner), ...privateReply });
  }
}

async function saveEdit(
  interaction: ModalSubmitInteraction, ledger: Ledger, access: Access, section: EditSection, id: number, version: string,
): Promise<void> {
  const previous = ledger.get(id);
  if (!previous) throw new LedgerError(missing);
  const changes: GigChanges = {};
  if (section === "identity") {
    changes.name = interaction.fields.getTextInputValue("name");
    const band = interaction.fields.getStringSelectValues("band")[0];
    if (!isBandSlug(band)) throw new LedgerError("Choose a valid band.");
    changes.band_slug = band;
    changes.status = interaction.fields.getStringSelectValues("status")[0] as GigStatus;
  } else {
    for (const key of section === "dates" ? dateKeys : locationKeys) {
      const raw = interaction.fields.getTextInputValue(key);
      const value = (isExactDateField(key) ? raw : raw?.trim()) || null;
      if (value !== previous[key]) changes[key] = value;
    }
  }

  access.requireWrite(interaction.guildId, interaction.user.id, previous.band_slug, changes.band_slug ?? previous.band_slug);
  const saved = ledger.update(id, version, changes);
  const view = editView(saved, interaction.user.id, "The ledger has been amended.");
  if (interaction.isFromMessage()) await interaction.update(view);
  else await interaction.reply({ ...view, ...privateReply });
}

export async function handleGigInteraction(interaction: Interaction, ledger: Ledger, access: Access): Promise<void> {
  try {
    if (interaction.isAutocomplete()) {
      if (interaction.commandName !== gigCommand.name) return;
      if (!access.canRead(interaction.guildId, interaction.user.id)) {
        await interaction.respond([]);
        return;
      }
      const focused = String(interaction.options.getFocused());
      const subcommand = interaction.options.getSubcommand();
      const writable = access.writableBands(interaction.user.id);
      if (subcommand === "add") {
        await interaction.respond(bands.filter(({ slug, name }) => writable.includes(slug) &&
          name.toLowerCase().includes(focused.trim().toLowerCase()))
          .map(({ slug, name }) => ({ name, value: slug })));
        return;
      }
      const gigs = ledger.search(focused, subcommand === "view" ? undefined : writable);
      await interaction.respond(gigs.map((gig) => ({
        name: `#${gig.id} · ${gig.band_name} · ${gig.name.replace(/\s+/g, " ")}`.slice(0, 100),
        value: String(gig.id),
      })));
      return;
    }

    if (interaction.isChatInputCommand()) {
      if (interaction.commandName !== gigCommand.name) return;
      access.requireRead(interaction.guildId, interaction.user.id);
      await handleCommand(interaction, ledger, access);
      return;
    }

    if (!(interaction.isButton() || interaction.isModalSubmit()) || !interaction.customId.startsWith("gig:")) return;
    const [, action, owner, target, argument] = interaction.customId.split(":");
    if (owner !== interaction.user.id) {
      throw new LedgerError("This ledger control is only available to the member who opened it.");
    }
    access.requireRead(interaction.guildId, owner);

    if (interaction.isButton() && action === "page" && isSchedule(target)) {
      const page = Number(argument);
      if (Number.isSafeInteger(page) && page >= 0) await interaction.update(scheduleView(ledger, target, page, owner));
      return;
    }
    const id = Number(target);
    if (!Number.isSafeInteger(id) || id < 1) throw new LedgerError("Invalid gig selection.");

    if (interaction.isButton() && action === "keep") {
      await interaction.update({ content: "Deletion cancelled.", embeds: [], components: [], allowedMentions: noMentions });
      return;
    }
    if (interaction.isButton() && isEditSection(action)) {
      const gig = ledger.get(id);
      if (!gig) throw new LedgerError(missing);
      access.requireWrite(interaction.guildId, owner, gig.band_slug);
      await interaction.showModal(editModal(action, gig, owner, access.writableBands(owner)));
      return;
    }

    const timestamp = new Date(Number(argument));
    if (!Number.isFinite(timestamp.getTime())) throw new LedgerError("This control is invalid. Reopen the gig.");
    const version = timestamp.toISOString();
    if (interaction.isButton() && action === "delete") {
      const gig = ledger.get(id);
      if (!gig) throw new LedgerError(missing);
      access.requireWrite(interaction.guildId, owner, gig.band_slug);
      ledger.remove(id, version);
      await interaction.update({ content: "Stricken from the records.", embeds: [], components: [], allowedMentions: noMentions });
    } else if (interaction.isModalSubmit() && action.startsWith("save-")) {
      const section = action.slice("save-".length);
      if (isEditSection(section)) await saveEdit(interaction, ledger, access, section, id, version);
    }
  } catch (error) {
    if (!(error instanceof LedgerError)) logError("Ledger interaction failed", error);
    if (interaction.isAutocomplete()) {
      if (!interaction.responded) await interaction.respond([]);
    } else if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      const content = error instanceof LedgerError ? error.message : "The ledger request failed. Check the record before retrying.";
      await interaction.reply({ content, ...privateReply });
    }
  }
}

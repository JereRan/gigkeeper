import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown,
  LabelBuilder, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from "discord.js";
import {
  bands, dateKeys, finnishDate, isExactDateField, ledgerToday, locationKeys, nameMax,
  optionalFields, statusLabels, statuses,
} from "./gigs.ts";
import type { BandSlug, Gig, OptionalField } from "./gigs.ts";
import { schedulePageSize } from "./ledger.ts";
import type { Ledger } from "./ledger.ts";

export const noMentions = { parse: [] as never[] };
export const privateReply = { flags: MessageFlags.Ephemeral, allowedMentions: noMentions } as const;
export const editSections = ["identity", "dates", "location"] as const;
export type EditSection = typeof editSections[number];
export type Schedule = BandSlug | "all";

const sectionLabels = {
  identity: "Band, name & status",
  dates: "Gig & travel dates",
  location: "Location & notes",
};

const ledgerFooter = "GigKeeper · The Sacred Ledger";

function text(value: string): string {
  // Block Markdown and angle-bracket constructs such as user and channel references.
  return escapeMarkdown(value).replaceAll("<", "‹").replaceAll(">", "›");
}

function dateRange(start: string | null, end: string | null): string | undefined {
  if (start && end && start !== end) return `${finnishDate(start)} – ${finnishDate(end)}`;
  if (start) return finnishDate(start);
  if (end) return `Through ${finnishDate(end)}`;
}

export function gigDate(gig: Gig): string {
  return dateRange(gig.start_date, gig.end_date) ??
    (gig.approximate_date ? text(gig.approximate_date) : "Date TBD");
}

function location(gig: Gig): string | undefined {
  return [gig.venue, gig.city, gig.country].filter((value) => value !== null).map(text).join(", ") || undefined;
}

function gigSummary(gig: Gig, showBand: boolean): string {
  const place = location(gig);
  const travel = dateRange(gig.travel_start, gig.travel_end);
  return [
    showBand ? `${gig.band_name} · ID: ${gig.id}` : `ID: ${gig.id}`,
    `📅 ${gigDate(gig)}`,
    place ? `📍 ${place}` : undefined,
    travel ? `✈️ ${travel}` : undefined,
  ].filter(Boolean).join("\n");
}

export function gigEmbed(gig: Gig): EmbedBuilder {
  const notes = gig.notes ? `\n\n**Notes**\n${text(gig.notes)}` : "";
  return new EmbedBuilder().setTitle(text(gig.name))
    .setDescription(`${statusLabels[gig.status]}\n\n${gigSummary(gig, true)}${notes}`)
    .setFooter({ text: ledgerFooter });
}

function button(id: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
  return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
}

export function editView(gig: Gig, owner: string, content: string) {
  return {
    content,
    embeds: [gigEmbed(gig)],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(editSections.map((section) =>
      button(`gig:${section}:${owner}:${gig.id}`, sectionLabels[section]),
    ))],
    allowedMentions: noMentions,
  };
}

export function removeView(gig: Gig, owner: string) {
  const version = Date.parse(gig.updated_at);
  return {
    content: "Permanently delete this gig? For a cancelled booking, edit its status instead.",
    embeds: [gigEmbed(gig)],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      button(`gig:delete:${owner}:${gig.id}:${version}`, "Permanently delete", ButtonStyle.Danger),
      button(`gig:keep:${owner}:${gig.id}`, "Keep gig"),
    )],
    allowedMentions: noMentions,
  };
}

function input(key: string, label: string, max: number | undefined, value: string | null, required = false): LabelBuilder {
  const field = new TextInputBuilder().setCustomId(key).setRequired(required)
    .setStyle(key === "notes" ? TextInputStyle.Paragraph : TextInputStyle.Short);
  if (max !== undefined) field.setMaxLength(max);
  if (value) field.setValue(value);
  return new LabelBuilder().setLabel(label).setTextInputComponent(field);
}

export function editModal(section: EditSection, gig: Gig, owner: string, writable: readonly BandSlug[]): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`gig:save-${section}:${owner}:${gig.id}:${Date.parse(gig.updated_at)}`)
    .setTitle(`Edit gig #${gig.id}`);

  if (section === "identity") {
    return modal.addLabelComponents(
      input("name", "Event name", nameMax, gig.name, true),
      new LabelBuilder().setLabel("Band").setStringSelectMenuComponent(
        new StringSelectMenuBuilder().setCustomId("band").setRequired(true)
          .addOptions(bands.filter(({ slug }) => writable.includes(slug))
            .map(({ name, slug }) => ({ label: name, value: slug, default: gig.band_slug === slug }))),
      ),
      new LabelBuilder().setLabel("Status").setStringSelectMenuComponent(
        new StringSelectMenuBuilder().setCustomId("status").setRequired(true)
          .addOptions(statuses.map((status) => ({ label: statusLabels[status], value: status, default: gig.status === status }))),
      ),
    );
  }

  const keys: readonly OptionalField[] = section === "dates" ? dateKeys : locationKeys;
  return modal.addLabelComponents(keys.map((key) => {
    const { label, max } = optionalFields[key];
    return isExactDateField(key)
      ? input(key, `${label} (YYYY-MM-DD)`, undefined, gig[key])
      : input(key, label, max, gig[key]);
  }));
}

export function scheduleView(ledger: Ledger, band: Schedule, requestedPage: number, owner: string) {
  const today = ledgerToday();
  const counts = ledger.upcomingCounts(band, today);
  const total = counts.confirmed + counts.unconfirmed;
  let page = requestedPage;
  let results = ledger.upcoming(band, page, today);
  // A stale page may vanish when someone edits the schedule.
  if (!results.gigs.length && page > 0) {
    page = 0;
    results = ledger.upcoming(band, page, today);
  }
  const scope = band === "all" ? "All bands" : bands.find(({ slug }) => slug === band)?.name;
  const summary = `${scope} · ${total} upcoming ${total === 1 ? "gig" : "gigs"}`;
  const heading = new EmbedBuilder().setTitle("📖 Upcoming gigs")
    .setDescription(results.gigs.length ? summary : `${summary}\n\nThe ledger lies dormant.`);
  const embeds = [heading];

  for (const status of ["confirmed", "unconfirmed"] as const) {
    const records = results.gigs.filter((gig) => gig.status === status);
    if (!records.length) continue;
    embeds.push(new EmbedBuilder().setTitle(`${statusLabels[status].toUpperCase()} (${counts[status]})`)
      .addFields(records.map((gig) => ({ name: text(gig.name), value: gigSummary(gig, band === "all") }))));
  }

  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  const pagination = page > 0 || results.hasNext;
  const footer = pagination ? `${ledgerFooter} · Page ${page + 1} of ${Math.ceil(total / schedulePageSize)}` : ledgerFooter;
  embeds.at(-1)?.setFooter({ text: footer });
  if (pagination) {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      button(`gig:page:${owner}:${band}:${page - 1}`, "Previous").setDisabled(page === 0),
      button(`gig:page:${owner}:${band}:${page + 1}`, "Next").setDisabled(!results.hasNext),
    ));
  }
  return { embeds, components, allowedMentions: noMentions };
}

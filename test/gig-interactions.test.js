import fs from "node:fs/promises";
import { PermissionFlagsBits, PermissionsBitField } from "discord.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Access } from "../src/access.ts";
import { gigCommand, pingCommand, pingReply } from "../src/commands.ts";
import { handleGigInteraction } from "../src/gig-interactions.ts";
import { editModal, editSections, scheduleView } from "../src/gig-views.ts";
import { Ledger } from "../src/ledger.ts";

const guildId = "123456789012345678";
const owner = "987654321098765432";
const member = "234567890123456789";
const bandServer = "345678901234567890";

function fakeInteraction({ kind = "command", userId = owner, guild = guildId, customId, subcommand, options = {} }) {
  const responses = [];
  return {
    responses,
    guildId: guild,
    user: { id: userId },
    customId,
    commandName: "gig",
    options: {
      getSubcommand: () => subcommand,
      getString: (name) => options[name] ?? null,
      getFocused: () => options.gig ?? options.band,
    },
    isAutocomplete: () => kind === "autocomplete",
    isChatInputCommand: () => kind === "command",
    isButton: () => kind === "button",
    isModalSubmit: () => kind === "modal",
    isFromMessage: () => true,
    isRepliable: () => kind !== "autocomplete",
    reply: async (value) => responses.push(value),
    update: async (value) => responses.push(value),
    respond: async (value) => responses.push(value),
    showModal: async (value) => responses.push(value.toJSON()),
  };
}

test("Discord command, modal and pagination payloads serialize within Discord limits", (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  assert.equal(pingCommand.toJSON().name, "ping");
  assert.equal(pingReply, "The Keeper has awakened!");
  assert.deepEqual(gigCommand.toJSON().options.map((option) => option.name), [
    "add", "edit", "remove", "view", "all", "stormpyre", "victimarum", "seidur", "oispa",
  ]);
  const addOptions = gigCommand.toJSON().options[0].options;
  assert.deepEqual(addOptions.filter((option) => option.required).map((option) => option.name), ["band", "name"]);
  assert.deepEqual(addOptions.find((option) => option.name === "status").choices.map((choice) => choice.value),
    ["unconfirmed", "confirmed", "cancelled", "completed"]);
  for (let i = 0; i < 6; i++) {
    const gig = ledger.create({
      band_slug: "stormpyre", name: "*".repeat(100), country: "*".repeat(80),
      city: "*".repeat(80), venue: "*".repeat(100), approximate_date: "*".repeat(100), notes: "*".repeat(900),
    }, owner);
    for (const section of editSections) assert.ok(editModal(section, gig, owner, access.writableBands(owner)).toJSON().components.length <= 5);
  }
  const page = scheduleView(ledger, "all", 0, owner);
  const embeds = page.embeds.map((embed) => embed.toJSON());
  const [heading, unconfirmed] = embeds;
  assert.equal(heading.description, "All bands · 6 upcoming gigs");
  assert.equal(unconfirmed.title, "🟡 UNCONFIRMED (6)");
  assert.equal(unconfirmed.fields.length, 5);
  assert.ok(unconfirmed.fields.every((field) => field.name.length <= 256 && field.value.length <= 1024));
  const size = embeds.reduce((sum, embed) =>
    sum + embed.title.length + (embed.description?.length ?? 0) + (embed.footer?.text.length ?? 0) +
    (embed.fields ?? []).reduce((total, field) => total + field.name.length + field.value.length, 0), 0);
  assert.ok(size <= 6000);
  assert.match(unconfirmed.footer.text, /Page 1 of 2/);
  assert.equal(page.components[0].toJSON().components[1].disabled, false);
  const next = scheduleView(ledger, "all", 1, owner);
  assert.equal(next.embeds[1].toJSON().fields.length, 1);
  assert.equal(next.embeds[1].toJSON().title, "🟡 UNCONFIRMED (6)");
  assert.equal(next.components[0].toJSON().components[1].disabled, true);
});

test("guards registered guild access and confirmation ownership, then handles confirmed and stale deletion", async (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  const payload = { subcommand: "add", options: { band: "seidur", name: "@everyone <@123> Soundcheck" } };
  const outside = fakeInteraction({ ...payload, guild: "another-guild" });
  await handleGigInteraction(outside, ledger, access);
  assert.match(outside.responses[0].content, /registered server/);
  assert.deepEqual(ledger.search(""), []);

  const add = fakeInteraction(payload);
  await handleGigInteraction(add, ledger, access);
  assert.deepEqual(add.responses[0].allowedMentions, { parse: [] });
  assert.match(add.responses[0].embeds[0].toJSON().title, /‹@123›/);
  const gig = ledger.search("")[0];
  const autocomplete = fakeInteraction({ kind: "autocomplete", options: { gig: "soundcheck" } });
  await handleGigInteraction(autocomplete, ledger, access);
  assert.equal(autocomplete.responses[0][0].value, String(gig.id));

  async function getConfirmation() {
    const command = fakeInteraction({ subcommand: "remove", options: { gig: String(gig.id) } });
    await handleGigInteraction(command, ledger, access);
    assert.ok(ledger.get(gig.id));
    return command.responses[0].components[0].toJSON().components;
  }

  const [confirm, keep] = await getConfirmation();
  const wrongUser = fakeInteraction({ kind: "button", customId: confirm.custom_id, userId: "another-user" });
  await handleGigInteraction(wrongUser, ledger, access);
  assert.match(wrongUser.responses[0].content, /member who opened/);
  const cancel = fakeInteraction({ kind: "button", customId: keep.custom_id });
  await handleGigInteraction(cancel, ledger, access);
  assert.equal(cancel.responses[0].content, "Deletion cancelled.");
  assert.ok(ledger.get(gig.id));

  const [old] = await getConfirmation();
  ledger.update(gig.id, gig.updated_at, { city: "Helsinki" });
  const stale = fakeInteraction({ kind: "button", customId: old.custom_id });
  await handleGigInteraction(stale, ledger, access);
  assert.match(stale.responses[0].content, /changed or been removed/);

  const [current] = await getConfirmation();
  const deletion = fakeInteraction({ kind: "button", customId: current.custom_id });
  await handleGigInteraction(deletion, ledger, access);
  assert.equal(deletion.responses[0].content, "Stricken from the records.");
  assert.equal(ledger.get(gig.id), undefined);
});

test("submitting the dates modal replaces old date precision while preserving unrelated values", async (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  const gig = ledger.create({ band_slug: "seidur", name: "Soundcheck", approximate_date: "November", city: "Turku" }, owner);
  const open = fakeInteraction({ kind: "button", customId: `gig:dates:${owner}:${gig.id}` });
  await handleGigInteraction(open, ledger, access);
  const submit = fakeInteraction({ kind: "modal", customId: open.responses[0].custom_id });
  submit.fields = {
    getTextInputValue: (key) => ({ start_date: "2027-11-12", approximate_date: "November" })[key] ?? "",
  };
  await handleGigInteraction(submit, ledger, access);
  assert.match(submit.responses[0].content, /amended/);
  const saved = ledger.get(gig.id);
  assert.equal(saved.start_date, "2027-11-12");
  assert.equal(saved.approximate_date, null);
  assert.equal(saved.city, "Turku");
});

test("each exact date gets a field-specific warning in both Discord entry paths before any write", async (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  const base = { band_slug: "seidur", name: "Dates", approximate_date: "November" };
  const gig = ledger.create(base, owner);
  const modal = editModal("dates", gig, owner, access.writableBands(owner)).toJSON();
  const options = gigCommand.toJSON().options[0].options;

  for (const [field, label] of Object.entries({
    start_date: "Gig start date", end_date: "Gig end date",
    travel_start: "Travel start date", travel_end: "Travel end date",
  })) {
    assert.equal(options.find((option) => option.name === field).max_length, undefined);
    assert.equal(modal.components.find(({ component }) => component.custom_id === field).component.max_length, undefined);

    for (const invalid of ["2028-03-130", "2027-02-29", "13.3.2028", " "]) {
      const error = new RegExp(`^${label} .*YYYY-MM-DD`);
      const add = fakeInteraction({
        subcommand: "add",
        options: { band: "seidur", name: "Do not save", status: "confirmed", [field]: invalid },
      });
      await handleGigInteraction(add, ledger, access);
      assert.match(add.responses[0].content, error);
      assert.deepEqual(ledger.search(""), [gig]);

      const submit = fakeInteraction({ kind: "modal", customId: modal.custom_id });
      submit.fields = {
        getTextInputValue: (key) => ({ approximate_date: "December", [field]: invalid })[key] ?? "",
      };
      await handleGigInteraction(submit, ledger, access);
      assert.match(submit.responses[0].content, error);
      assert.deepEqual(ledger.get(gig.id), gig);
    }
  }

  const exact = ledger.update(gig.id, gig.updated_at, { start_date: "2028-02-29", end_date: "2028-03-01" });
  const clear = fakeInteraction({ kind: "modal", customId: editModal("dates", exact, owner, access.writableBands(owner)).toJSON().custom_id });
  clear.fields = { getTextInputValue: (key) => (key === "start_date" ? exact.start_date : "") };
  await handleGigInteraction(clear, ledger, access);
  assert.match(clear.responses[0].content, /amended/);
  assert.equal(ledger.get(gig.id).end_date, null);
});

test("creation accepts all statuses and gig cards and single-page schedules share a visual vocabulary", async (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  for (const [status, indicator] of Object.entries({
    confirmed: "🟢 Confirmed", unconfirmed: "🟡 Unconfirmed", cancelled: "🔴 Cancelled", completed: "⚪ Completed",
  })) {
    const add = fakeInteraction({
      subcommand: "add",
      options: { band: "seidur", name: status, status, city: "Helsinki", travel_start: "2080-03-12" },
    });
    await handleGigInteraction(add, ledger, access);
    const [gig] = ledger.search(status);
    assert.equal(gig.status, status);
    const card = add.responses[0].embeds[0].toJSON();
    assert.equal(card.title, status);
    assert.equal(card.description, `${indicator}\n\nSeidur · ID: ${gig.id}\n📅 Date TBD\n📍 Helsinki\n✈️ 12.03.2080`);
  }
  const addDefault = fakeInteraction({ subcommand: "add", options: { band: "stormpyre", name: "Default booking" } });
  await handleGigInteraction(addDefault, ledger, access);
  assert.equal(ledger.search("Default booking")[0].status, "unconfirmed");

  const page = scheduleView(ledger, "all", 0, owner);
  const [heading, confirmed, unconfirmed] = page.embeds.map((embed) => embed.toJSON());
  assert.equal(heading.title, "📖 Upcoming gigs");
  assert.equal(heading.description, "All bands · 3 upcoming gigs");
  assert.equal(confirmed.title, "🟢 CONFIRMED (1)");
  assert.equal(unconfirmed.title, "🟡 UNCONFIRMED (2)");
  const last = unconfirmed.fields.at(-1);
  assert.equal(last.name, "Default booking");
  assert.match(last.value, /^Stormpyre · ID: \d+\n📅 Date TBD$/);
  assert.equal(unconfirmed.footer.text, "GigKeeper · The Sacred Ledger");
  assert.deepEqual(page.components, []);

  const stormpyre = scheduleView(ledger, "stormpyre", 0, owner).embeds.map((embed) => embed.toJSON());
  assert.equal(stormpyre[0].description, "Stormpyre · 1 upcoming gig");
  assert.match(stormpyre[1].fields[0].value, /^ID: \d+\n📅 Date TBD$/);
});

test("members read the whole ledger in any registered server while autocomplete and writes follow band membership", async (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  ledger.registerServer(bandServer, "Band server");
  for (const band of ["stormpyre", "victimarum", "seidur"]) {
    ledger.create({ band_slug: band, name: band, notes: "Details", travel_start: "2080-08-03" }, owner);
  }
  const stormpyre = ledger.search("stormpyre")[0];
  const vict = ledger.search("victimarum")[0];
  async function run(subcommand, options = {}, overrides = {}) {
    const interaction = fakeInteraction({ subcommand, options, userId: member, guild: bandServer, ...overrides });
    await handleGigInteraction(interaction, ledger, access);
    return interaction.responses[0];
  }

  assert.match((await run("all")).content, /access requires/);
  assert.match((await run("view", { gig: String(stormpyre.id) })).content, /access requires/);
  assert.match((await run("add", { band: "seidur", name: "Blocked" })).content, /access requires/);
  assert.deepEqual(await run("edit", { gig: "" }, { kind: "autocomplete" }), []);

  ledger.addMember("victimarum", member);
  const schedule = await run("all");
  assert.equal(schedule.flags, 64);
  assert.deepEqual(schedule.embeds[1].toJSON().fields.map(({ name }) => name), ["stormpyre", "victimarum", "seidur"]);
  for (const guild of [guildId, bandServer]) {
    assert.match((await run("stormpyre", {}, { guild })).embeds[1].toJSON().fields[0].value, /✈️ 03.08.2080/);
  }
  const detail = await run("view", { gig: String(stormpyre.id) });
  assert.match(detail.embeds[0].toJSON().description, /Details/);
  assert.equal(detail.components, undefined);
  assert.match((await run("all", {}, { guild: null })).content, /registered server/);
  assert.match((await run("all", {}, { guild: "unregistered", userId: owner })).content, /registered server/);
  assert.deepEqual((await run("add", { band: "" }, { kind: "autocomplete" })).map(({ value }) => value), ["victimarum"]);
  assert.deepEqual((await run("remove", { gig: "" }, { kind: "autocomplete" })).map(({ value }) => value), [String(vict.id)]);
  assert.equal((await run("view", { gig: "" }, { kind: "autocomplete" })).length, 3);

  assert.match((await run("add", { band: "stormpyre", name: "Blocked" })).content, /only change gigs/);
  for (const action of ["edit", "remove"]) {
    assert.match((await run(action, { gig: String(stormpyre.id) })).content, /only change gigs/);
  }
  assert.match((await run("add", { band: "victimarum", name: "Allowed" })).content, /Inscribed/);
  assert.match((await run("edit", { gig: String(stormpyre.id) }, { userId: owner })).content, /details/);

  async function openIdentity() {
    return run(undefined, {}, { kind: "button", customId: `gig:identity:${member}:${vict.id}` });
  }
  const limitedModal = await openIdentity();
  assert.deepEqual(limitedModal.components[1].component.options.map(({ value }) => value), ["victimarum"]);
  async function moveGig(modal) {
    const submit = fakeInteraction({ kind: "modal", customId: modal.custom_id, userId: member, guild: bandServer });
    submit.fields = {
      getTextInputValue: () => vict.name,
      getStringSelectValues: (field) => [field === "band" ? "stormpyre" : "confirmed"],
    };
    await handleGigInteraction(submit, ledger, access);
    return submit.responses[0].content;
  }
  assert.match(await moveGig(limitedModal), /only change gigs/);
  ledger.addMember("stormpyre", member);
  const widerModal = await openIdentity();
  assert.deepEqual(widerModal.components[1].component.options.map(({ value }) => value), ["stormpyre", "victimarum"]);
  assert.match(await moveGig(widerModal), /amended/);
  assert.equal(ledger.get(vict.id).band_slug, "stormpyre");
  assert.equal(ledger.get(vict.id).status, "confirmed");
});

test("revoked memberships and servers cannot reuse open gig forms, confirmations or paging controls", async (t) => {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  ledger.registerServer(bandServer, "Band server");
  ledger.addMember("victimarum", member);
  ledger.addMember("stormpyre", member);
  const gig = ledger.create({ band_slug: "victimarum", name: "Open form" }, owner);
  for (let i = 0; i < 5; i++) ledger.create({ band_slug: "stormpyre", name: `Gig ${i}` }, owner);

  async function run(options) {
    const interaction = fakeInteraction({ userId: member, guild: bandServer, ...options });
    await handleGigInteraction(interaction, ledger, access);
    return interaction.responses[0];
  }
  const dates = await run({ kind: "button", customId: `gig:dates:${member}:${gig.id}` });
  const remove = await run({ subcommand: "remove", options: { gig: String(gig.id) } });
  const schedule = await run({ subcommand: "all" });
  const confirm = remove.components[0].toJSON().components[0].custom_id;
  const next = schedule.components[0].toJSON().components[1].custom_id;

  ledger.removeMember("victimarum", member);
  const submit = fakeInteraction({ kind: "modal", customId: dates.custom_id, userId: member, guild: bandServer });
  submit.fields = { getTextInputValue: (key) => key === "start_date" ? "2080-03-13" : "" };
  await handleGigInteraction(submit, ledger, access);
  assert.match(submit.responses[0].content, /only change gigs/);
  assert.match((await run({ kind: "button", customId: confirm })).content, /only change gigs/);
  assert.deepEqual(ledger.get(gig.id), gig);
  assert.ok((await run({ kind: "button", customId: next })).embeds);

  ledger.removeMember("stormpyre", member);
  assert.match((await run({ kind: "button", customId: next })).content, /access requires/);
  ledger.addMember("stormpyre", member);
  ledger.disableServer(bandServer);
  assert.match((await run({ kind: "button", customId: next })).content, /registered server/);
});

function pintFixture(t) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, guildId, new Set([owner]));
  ledger.registerServer(bandServer, "Band server");
  ledger.addMember("seidur", member);

  return async ({ userId = member, guild = bandServer, permission = true, rejectUpload = false } = {}) => {
    const interaction = fakeInteraction({ subcommand: "oispa", userId, guild });
    interaction.appPermissions = new PermissionsBitField(permission ? PermissionFlagsBits.AttachFiles : 0n);
    if (rejectUpload) {
      const reply = interaction.reply;
      interaction.reply = async (value) => {
        if (value.files) throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
        return reply(value);
      };
    }
    await handleGigInteraction(interaction, ledger, access);
    assert.equal(interaction.responses.length, 1);
    return interaction.responses[0];
  };
}

test("oispa posts only the original public attachment for members and global admins", async (t) => {
  const run = pintFixture(t);
  const name = "OISPAKALJAA.webp";
  const attachment = await fs.readFile(new URL("../assets/OISPAKALJAA.webp", import.meta.url));
  for (const userId of [member, owner]) {
    assert.deepEqual(await run({ userId }), { files: [{ name, attachment }] });
  }
});

test("oispa privately denies non-members and admins outside registered servers", async (t) => {
  const run = pintFixture(t);
  for (const result of [await run({ userId: "456789012345678901" }), await run({ userId: owner, guild: "456789012345678901" })]) {
    assert.equal(result.flags, 64);
    assert.match(result.content, /access requires/);
    assert.equal(result.files, undefined);
  }
});

test("oispa reports a missing image privately", async (t) => {
  const run = pintFixture(t);
  t.mock.method(fs, "readFile", async () => { throw new Error("ENOENT"); });
  const result = await run();
  assert.equal(result.flags, 64);
  assert.match(result.content, /image is unavailable/);
  assert.equal(result.files, undefined);
});

test("oispa reports missing attachment permission privately before or during upload", async (t) => {
  const run = pintFixture(t);
  for (const result of [await run({ permission: false }), await run({ rejectUpload: true })]) {
    assert.equal(result.flags, 64);
    assert.match(result.content, /Attach Files/);
    assert.equal(result.files, undefined);
  }
});

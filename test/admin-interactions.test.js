import assert from "node:assert/strict";
import { test } from "node:test";
import { Access } from "../src/access.ts";
import { AdminInteractions } from "../src/admin-interactions.ts";
import { readAdminIds } from "../src/config.ts";
import { Ledger } from "../src/ledger.ts";
import { replaceGuildCommands } from "../src/registration.ts";

const headquarters = "123456789012345678";
const owner = "987654321098765432";
const otherAdmin = "234567890123456789";
const member = "345678901234567890";
const server = "456789012345678901";
const applicationId = "567890123456789012";

function fake({ group = "member", action = "list", guildId = headquarters, userId = owner, values = {}, customId } = {}) {
  const interaction = {
    applicationId,
    guildId,
    user: { id: userId },
    commandName: "admin",
    customId,
    deferred: false,
    responses: [],
    options: {
      getSubcommandGroup: () => group,
      getSubcommand: () => action,
      getString: (name) => values[name] ?? null,
      getUser: (name) => values[name] ?? null,
    },
    isChatInputCommand: () => !customId,
    isButton: () => Boolean(customId),
    reply: async (value) => interaction.responses.push(value),
    update: async (value) => interaction.responses.push(value),
    editReply: async (value) => interaction.responses.push(value),
    deferReply: async (value) => {
      assert.equal(value.flags, 64);
      interaction.deferred = true;
    },
    deferUpdate: async () => { interaction.deferred = true; },
  };
  return interaction;
}

function setup(t, overrides = {}) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  const access = new Access(ledger, headquarters, new Set([owner, otherAdmin]));
  const admin = new AdminInteractions(ledger, access, {
    guildName: async () => "Band server",
    replaceCommands: async () => {},
    displayName: (id) => id === member ? "Member <@123>" : undefined,
    hasGuild: (id) => id === headquarters,
    ...overrides,
  });
  async function run(options) {
    const interaction = fake(options);
    await admin.handle(interaction);
    const response = interaction.responses[0];
    return { ...response, ...response.embeds[0].toJSON() };
  }
  return { ledger, access, run };
}

function confirm(response) {
  return response.components[0].toJSON().components[0].custom_id;
}

test("admin startup configuration requires valid string snowflakes", () => {
  assert.deepEqual([...readAdminIds(`  ${owner}, ${otherAdmin},${owner} `)], [owner, otherAdmin]);
  for (const invalid of ["", " ", "not-an-id", `${owner},`, "18446744073709551616", "012345678901234567"]) {
    assert.throws(() => readAdminIds(invalid), /GIGKEEPER_ADMIN_IDS/);
  }
});

test("membership commands require an administrator at headquarters and apply immediately", async (t) => {
  const { ledger, access, run } = setup(t);
  ledger.registerServer(server, "Band server");
  ledger.addMember("seidur", member);
  const grant = { action: "add", values: { band: "victimarum", user: { id: member } } };
  assert.match((await run({ ...grant, userId: member })).description, /only available to global administrators/);
  assert.match((await run({ ...grant, guildId: server })).description, /at headquarters/);
  assert.match((await run({ ...grant, guildId: null })).description, /at headquarters/);
  assert.match((await run({ ...grant, values: { band: "victimarum" } })).description, /exactly one/);
  assert.match((await run({ ...grant, values: { ...grant.values, "user-id": member } })).description, /exactly one/);
  assert.match((await run({ ...grant, values: { band: "victimarum", "user-id": "invalid" } })).description, /valid Discord user ID/);
  assert.match((await run({ ...grant, values: { ...grant.values, band: "unknown" } })).description, /valid band/);
  assert.deepEqual(access.writableBands(member), ["seidur"]);

  const granted = await run(grant);
  assert.match(granted.title, /Membership granted/);
  assert.equal(granted.flags, 64);
  const duplicate = await run(grant);
  assert.equal(duplicate.title, "📜 Already a band member");
  assert.equal(duplicate.description, `Member ‹@123› · \`${member}\` is already a member of **Victimarum**.`);
  assert.equal(duplicate.flags, 64);
  assert.deepEqual(ledger.members("victimarum"), [member]);
  assert.ok(access.writableBands(member).includes("victimarum"));
  const list = await run({ values: { band: "victimarum" } });
  assert.match(list.description, /Global administrators/);
  assert.match(list.description, new RegExp(otherAdmin));
  assert.match(list.description, /Member ‹@123›/);
  assert.doesNotMatch(list.description, /Seidur|<@/);
  assert.deepEqual(list.allowedMentions, { parse: [] });

  const gig = ledger.create({ band_slug: "victimarum", name: "Keep its history" }, member);
  const revoke = { action: "remove", values: { band: "victimarum", "user-id": member } };
  const pending = await run(revoke);
  assert.ok(access.writableBands(member).includes("victimarum"));
  assert.match((await run({ userId: otherAdmin, customId: confirm(pending) })).description, /belongs to/);
  assert.match((await run({ customId: confirm(pending) })).title, /Membership revoked/);
  assert.deepEqual(access.writableBands(member), ["seidur"]);
  assert.deepEqual(ledger.get(gig.id), gig);
  assert.match((await run(revoke)).title, /No membership to remove/);
});

test("server onboarding verifies access and publishes commands before granting ledger access", async (t) => {
  const calls = [];
  let failure = "lookup";
  const { ledger, access, run } = setup(t, {
    guildName: async (id) => {
      calls.push(["lookup", id]);
      if (failure === "lookup") throw new Error("Missing access");
      return "Band server";
    },
    replaceCommands: async (app, id, mode) => {
      calls.push([app, id, mode]);
      assert.equal(access.canRead(id, owner), false);
      if (failure === "registration") throw new Error("Registration failed");
    },
  });
  assert.equal(ledger.server(headquarters).active, 1);
  const add = { group: "server", action: "add", values: { "server-id": server } };
  assert.match((await run(add)).description, /Could not verify access/);
  assert.equal(ledger.server(server), undefined);
  assert.deepEqual(calls, [["lookup", server]]);
  failure = "registration";
  assert.match((await run(add)).description, /access is still disabled/);
  assert.equal(ledger.server(server), undefined);
  failure = null;
  assert.match((await run(add)).title, /Server registered/);
  assert.deepEqual(calls.slice(-2), [["lookup", server], [applicationId, server, "regular"]]);
  assert.equal(ledger.server(server).name, "Band server");
  assert.ok(access.canRead(server, owner));
  assert.match((await run(add)).title, /already registered/);
  assert.equal(calls.length, 5);
  const list = await run({ group: "server" });
  assert.match(list.description, /Headquarters/);
  assert.match(list.description, /Band server/);
});

test("server removal protects headquarters, revokes access before cleanup and can retry failed cleanup", async (t) => {
  let fail = true;
  const { ledger, access, run } = setup(t, {
    replaceCommands: async (app, id, mode) => {
      assert.deepEqual([app, id, mode], [applicationId, server, "remove"]);
      assert.equal(access.canRead(id, owner), false);
      if (fail) throw new Error("Cannot reach Discord");
    },
  });
  ledger.registerServer(server, "Band server");
  ledger.addMember("seidur", member);
  const gig = ledger.create({ band_slug: "seidur", name: "Keep the booking" }, member);
  const remove = (id) => ({ group: "server", action: "remove", values: { "server-id": id } });
  assert.match((await run(remove(headquarters))).description, /cannot be removed/);
  assert.match((await run({ customId: `admin:${owner}:remove-server:${headquarters}` })).description, /cannot be removed/);
  const pending = await run(remove(server));
  assert.ok(access.canRead(server, member));
  assert.match((await run({ customId: confirm(pending) })).description, /access has been revoked.*cleanup failed/);
  assert.equal(ledger.server(server).active, 0);
  assert.equal(access.canRead(server, member), false);
  assert.match((await run({ group: "server" })).description, /Command cleanup pending/);

  fail = false;
  const retry = await run(remove(server));
  assert.match((await run({ customId: confirm(retry) })).title, /Server removed/);
  assert.equal(ledger.server(server), undefined);
  assert.deepEqual(ledger.memberBands(member), ["seidur"]);
  assert.deepEqual(ledger.get(gig.id), gig);
});

test("Discord registration targets guild routes and only headquarters gets administration commands", async () => {
  const calls = [];
  const rest = { put: async (route, { body }) => calls.push([route, body.map(({ name }) => name)]) };
  await replaceGuildCommands(rest, applicationId, headquarters, "headquarters");
  await replaceGuildCommands(rest, applicationId, server, "regular");
  await replaceGuildCommands(rest, applicationId, server, "remove");
  assert.deepEqual(calls, [
    [`/applications/${applicationId}/guilds/${headquarters}/commands`, ["ping", "gig", "admin"]],
    [`/applications/${applicationId}/guilds/${server}/commands`, ["ping", "gig"]],
    [`/applications/${applicationId}/guilds/${server}/commands`, []],
  ]);
});

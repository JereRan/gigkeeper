import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Access } from "../src/access.ts";
import { finnishDate, isExactDate, ledgerToday, optionalKeys } from "../src/gigs.ts";
import { Ledger } from "../src/ledger.ts";

const creator = "123456789012345678";
const minimal = { band_slug: "stormpyre", name: "First booking" };

test("upgrades a Milestone II ledger without changing bookings, IDs or assigning memberships", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "gigkeeper-upgrade-"));
  let reopened;
  t.after(() => {
    reopened?.close();
    rmSync(directory, { recursive: true });
  });
  const path = join(directory, "ledger.sqlite");
  const original = new Ledger(path);
  const gig = original.create({ ...minimal, status: "confirmed", start_date: "2080-08-03" }, creator);
  original.close();
  // The Milestone II ledger has the same booking schema and neither authorization table.
  const fixture = new DatabaseSync(path);
  fixture.exec("DROP TABLE band_memberships; DROP TABLE discord_servers;");
  fixture.close();

  const upgraded = new Ledger(path);
  const headquarters = "234567890123456789";
  const admins = new Set(["345678901234567890"]);
  const access = new Access(upgraded, headquarters, admins);
  assert.deepEqual(upgraded.get(gig.id), gig);
  assert.deepEqual(upgraded.memberBands(creator), []);
  assert.equal(access.canRead(headquarters, creator), false);
  assert.equal(upgraded.addMember("stormpyre", creator), true);
  assert.equal(upgraded.addMember("stormpyre", creator), false);
  upgraded.close();

  reopened = new Ledger(path);
  const sameAccess = new Access(reopened, headquarters, admins);
  assert.equal(sameAccess.canRead(headquarters, creator), true);
  assert.deepEqual(reopened.get(gig.id), gig);
  assert.equal(reopened.servers().length, 1);
  assert.ok(reopened.create({ ...minimal, name: "Next booking" }, creator).id > gig.id);
});

function inMemory(t) {
  const ledger = new Ledger(":memory:");
  t.after(() => ledger.close());
  return ledger;
}

test("initializes and seeds exactly three bands by slug; data persists when reopened", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "gigkeeper-test-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const path = join(directory, "nested", "ledger.sqlite");
  const first = new Ledger(path);
  const record = first.create(minimal, creator);
  first.close();
  const reopened = new Ledger(path);
  try {
    assert.deepEqual(reopened.get(record.id), record);
    const inspection = new DatabaseSync(path, { readOnly: true });
    try {
      const bands = inspection.prepare("SELECT name, slug FROM bands ORDER BY slug").all();
      assert.deepEqual(bands.map((row) => [row.name, row.slug]), [
        ["Seidur", "seidur"], ["Stormpyre", "stormpyre"], ["Victimarum", "victimarum"],
      ]);
    } finally {
      inspection.close();
    }
  } finally {
    reopened.close();
  }
});

test("creates a gig with just band and name, or with all compatible details", (t) => {
  const ledger = inMemory(t);
  const record = ledger.create(minimal, creator);
  assert.equal(record.band_name, "Stormpyre");
  assert.equal(record.name, minimal.name);
  assert.equal(record.status, "unconfirmed");
  assert.equal(record.created_by, creator);
  assert.equal(record.created_at, record.updated_at);
  assert.ok(Number.isFinite(Date.parse(record.created_at)));
  for (const key of optionalKeys) assert.equal(record[key], null);

  const full = {
    start_date: "2027-09-10", end_date: "2027-09-11", country: "Finland", city: "Tampere",
    venue: "Klubi", travel_start: "2027-09-09", travel_end: "2027-09-12", notes: "Backline provided.",
  };
  const complete = ledger.create({ ...minimal, ...full }, creator);
  for (const [key, value] of Object.entries(full)) assert.equal(complete[key], value);
  assert.deepEqual(ledger.get(complete.id), complete);
  assert.equal(ledger.create({ ...minimal, approximate_date: " September 2027 " }, creator).approximate_date, "September 2027");
});

test("patches selected fields, clears optional values, and switches date modes", (t) => {
  const ledger = inMemory(t);
  const original = ledger.create({
    ...minimal, start_date: "2027-09-10", end_date: "2027-09-11", city: "Turku",
    country: "Finland", venue: "Venue", travel_start: "2027-09-08", travel_end: "2027-09-12", notes: "Check load-in",
  }, creator);
  const amended = ledger.update(original.id, original.updated_at, {
    band_slug: "victimarum", name: "New name", status: "confirmed", approximate_date: "September 2027",
    city: " ", country: null, venue: null, travel_start: null, travel_end: null,
  });
  assert.equal(amended.band_name, "Victimarum");
  assert.equal(amended.name, "New name");
  assert.equal(amended.status, "confirmed");
  assert.equal(amended.approximate_date, "September 2027");
  for (const key of ["start_date", "end_date", "city", "country", "venue", "travel_start", "travel_end"]) {
    assert.equal(amended[key], null);
  }
  assert.equal(amended.notes, original.notes);
  assert.equal(amended.created_by, original.created_by);
  assert.equal(amended.created_at, original.created_at);
  assert.ok(amended.updated_at > original.updated_at);

  const exact = ledger.update(amended.id, amended.updated_at, { start_date: "2027-09-10", notes: null });
  assert.equal(exact.approximate_date, null);
  assert.equal(exact.notes, null);
  const undated = ledger.update(exact.id, exact.updated_at, { start_date: null });
  assert.equal(undated.start_date, null);
});

test("rejects stale changes and deletion, keeps other records, and never reuses a deleted ID", (t) => {
  const ledger = inMemory(t);
  const original = ledger.create(minimal, creator);
  const revised = ledger.update(original.id, original.updated_at, { name: "Revised" });
  assert.throws(() => ledger.update(original.id, original.updated_at, { city: "Turku" }), /changed or been removed/);
  assert.throws(() => ledger.remove(original.id, original.updated_at), /changed or been removed/);
  assert.deepEqual(ledger.get(original.id), revised);
  ledger.remove(revised.id, revised.updated_at);
  assert.equal(ledger.get(revised.id), undefined);
  assert.throws(() => ledger.remove(revised.id, revised.updated_at), /changed or been removed/);
  assert.ok(ledger.create(minimal, creator).id > revised.id);
});

test("validates real dates and date ranges without affecting stored records", (t) => {
  assert.equal(finnishDate("2028-02-29"), "29.02.2028");
  assert.equal(ledgerToday(new Date("2027-09-01T22:00:00Z")), "2027-09-02");
  for (const date of ["2028-02-29", "2027-12-31"]) assert.ok(isExactDate(date));
  for (const date of ["0000-01-01", "2027-02-29", "2027-04-31", "2027-13-01", "2027-09-00", "2027-9-01", "01.09.2027"]) {
    assert.equal(isExactDate(date), false, date);
  }

  const ledger = inMemory(t);
  for (const changes of [
    { start_date: "2027-02-29" },
    { end_date: "2027-01-01" },
    { start_date: "2027-08-03", end_date: "2027-08-01" },
    { travel_start: "2027-08-03", travel_end: "2027-08-01" },
    { start_date: "2027-08-03", approximate_date: "August" },
  ]) {
    assert.throws(() => ledger.create({ ...minimal, ...changes }, creator), /date|Travel/);
  }
  assert.deepEqual(ledger.search(""), []);
  const valid = ledger.create({ ...minimal, start_date: "2027-08-03", end_date: "2027-08-04" }, creator);
  assert.throws(() => ledger.update(valid.id, valid.updated_at, { start_date: null }), /requires a start date/);
  assert.throws(() => ledger.update(valid.id, valid.updated_at, { status: "draft" }), /valid gig status/);
  assert.deepEqual(ledger.get(valid.id), valid);
});

test("filters and paginates upcoming gigs by status, band and final show date", (t) => {
  const ledger = inMemory(t);
  function add(name, fields = {}, status = "unconfirmed") {
    const gig = ledger.create({ ...minimal, ...fields, name }, creator);
    return status === "unconfirmed" ? gig : ledger.update(gig.id, gig.updated_at, { status });
  }
  const cancelled = add("Cancelled", { start_date: "2027-10-10" }, "cancelled");
  const completed = add("Completed", { start_date: "2027-10-10" }, "completed");
  const past = add("Past", { start_date: "2027-09-01", travel_end: "2027-09-12" }, "confirmed");
  add("Undated", {}, "confirmed");
  add("Approximate", { approximate_date: "Maybe last spring" }, "confirmed");
  add("Later", { start_date: "2027-09-07" }, "confirmed");
  add("In progress", { start_date: "2027-09-02", end_date: "2027-09-03" }, "confirmed");
  add("Same day");
  const sameDay = ledger.search("Same day")[0];
  ledger.update(sameDay.id, sameDay.updated_at, { start_date: "2027-09-03" });
  const other = add("Öther band", { band_slug: "seidur", start_date: "2027-09-04" });

  const today = "2027-09-03";
  assert.deepEqual({ ...ledger.upcomingCounts("all", today) }, { confirmed: 4, unconfirmed: 2 });
  assert.deepEqual({ ...ledger.upcomingCounts("seidur", today) }, { confirmed: 0, unconfirmed: 1 });
  const first = ledger.upcoming("all", 0, today);
  assert.deepEqual(first.gigs.map((gig) => gig.name), ["In progress", "Later", "Approximate", "Undated", "Same day"]);
  assert.equal(first.hasNext, true);
  assert.deepEqual(ledger.upcoming("all", 1, today), { gigs: [other], hasNext: false });
  assert.equal(ledger.upcoming("stormpyre", 0, today).hasNext, false);
  assert.deepEqual(ledger.upcoming("seidur", 0, today).gigs, [other]);
  assert.deepEqual(ledger.upcoming("victimarum", 0, today).gigs, []);
  assert.equal(ledger.get(cancelled.id).status, "cancelled");
  assert.equal(ledger.get(completed.id).status, "completed");
  assert.equal(ledger.get(past.id).status, "confirmed");
  assert.deepEqual(ledger.search("öther"), [other]);
  assert.deepEqual(ledger.search(`#${other.id}`), [other]);
});

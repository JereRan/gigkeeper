import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bands, LedgerError, ledgerToday, validateGig } from "./gigs.ts";
import type { BandSlug, Gig, GigChanges, GigDetails, NewGig } from "./gigs.ts";

const schema = `
  CREATE TABLE IF NOT EXISTS bands (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    slug TEXT NOT NULL UNIQUE CHECK (length(trim(slug)) > 0)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS gigs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    band_id INTEGER NOT NULL REFERENCES bands(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    status TEXT NOT NULL DEFAULT 'unconfirmed'
      CHECK (status IN ('unconfirmed', 'confirmed', 'cancelled', 'completed')),
    start_date TEXT,
    end_date TEXT CHECK (end_date IS NULL OR (start_date IS NOT NULL AND end_date >= start_date)),
    approximate_date TEXT CHECK (approximate_date IS NULL OR start_date IS NULL),
    country TEXT,
    city TEXT,
    venue TEXT,
    travel_start TEXT,
    travel_end TEXT CHECK (travel_end IS NULL OR travel_start IS NULL OR travel_end >= travel_start),
    notes TEXT,
    created_by TEXT NOT NULL CHECK (length(trim(created_by)) > 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE INDEX IF NOT EXISTS gigs_band_status_date ON gigs(band_id, status, start_date);

  CREATE TABLE IF NOT EXISTS band_memberships (
    band_id INTEGER NOT NULL REFERENCES bands(id),
    discord_user_id TEXT NOT NULL,
    PRIMARY KEY (band_id, discord_user_id)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS band_memberships_user ON band_memberships(discord_user_id);

  CREATE TABLE IF NOT EXISTS discord_servers (
    guild_id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  ) STRICT;
`;

const selectGigs = `
  SELECT gigs.*, bands.slug AS band_slug, bands.name AS band_name
  FROM gigs JOIN bands ON bands.id = gigs.band_id
`;
const returnedGig = `
  RETURNING *,
    (SELECT slug FROM bands WHERE bands.id = gigs.band_id) AS band_slug,
    (SELECT name FROM bands WHERE bands.id = gigs.band_id) AS band_name
`;
const outdated = "This gig has changed or been removed. Reopen it to try again.";
const upcomingFilter = `
  WHERE ($band = 'all' OR bands.slug = $band)
    AND gigs.status IN ('confirmed', 'unconfirmed')
    AND (gigs.start_date IS NULL OR coalesce(gigs.end_date, gigs.start_date) >= $today)
`;
export const schedulePageSize = 5;

function detailsParams(gig: GigDetails) {
  return {
    band: gig.band_slug,
    name: gig.name,
    status: gig.status,
    start: gig.start_date,
    end: gig.end_date,
    approximate: gig.approximate_date,
    country: gig.country,
    city: gig.city,
    venue: gig.venue,
    travelStart: gig.travel_start,
    travelEnd: gig.travel_end,
    notes: gig.notes,
  };
}

export interface DiscordServer {
  guild_id: string;
  name: string;
  active: 0 | 1;
}

export class Ledger {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    try {
      this.db.exec("PRAGMA busy_timeout = 3000; BEGIN IMMEDIATE;");
      this.db.function("lower_text", { deterministic: true }, (value) => String(value).toLowerCase());
      this.db.exec(schema);
      const seed = this.db.prepare("INSERT INTO bands (name, slug) VALUES (?, ?) ON CONFLICT(slug) DO NOTHING");
      for (const band of bands) seed.run(band.name, band.slug);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  memberBands(userId: string): BandSlug[] {
    const rows = this.db.prepare(`
      SELECT bands.slug FROM band_memberships JOIN bands ON bands.id = band_memberships.band_id
      WHERE discord_user_id = ?
    `).all(userId) as { slug: BandSlug }[];
    return rows.map(({ slug }) => slug);
  }

  addMember(band: BandSlug, userId: string): boolean {
    return this.db.prepare(`
      INSERT INTO band_memberships (band_id, discord_user_id)
      VALUES ((SELECT id FROM bands WHERE slug = ?), ?) ON CONFLICT DO NOTHING
    `).run(band, userId).changes !== 0;
  }

  removeMember(band: BandSlug, userId: string): boolean {
    return this.db.prepare(`
      DELETE FROM band_memberships
      WHERE band_id = (SELECT id FROM bands WHERE slug = ?) AND discord_user_id = ?
    `).run(band, userId).changes !== 0;
  }

  members(band: BandSlug): string[] {
    const rows = this.db.prepare(`
      SELECT discord_user_id FROM band_memberships JOIN bands ON bands.id = band_memberships.band_id
      WHERE bands.slug = ? ORDER BY discord_user_id
    `).all(band) as { discord_user_id: string }[];
    return rows.map(({ discord_user_id }) => discord_user_id);
  }

  registerServer(guildId: string, name: string): void {
    this.db.prepare(`
      INSERT INTO discord_servers (guild_id, name) VALUES (?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET name = excluded.name, active = 1
    `).run(guildId, name);
  }

  server(guildId: string): DiscordServer | undefined {
    return this.db.prepare("SELECT * FROM discord_servers WHERE guild_id = ?").get(guildId) as DiscordServer | undefined;
  }

  servers(): DiscordServer[] {
    return this.db.prepare("SELECT * FROM discord_servers ORDER BY name COLLATE NOCASE, guild_id")
      .all() as unknown as DiscordServer[];
  }

  disableServer(guildId: string): void {
    this.db.prepare("UPDATE discord_servers SET active = 0 WHERE guild_id = ?").run(guildId);
  }

  finishServerRemoval(guildId: string): void {
    this.db.prepare("DELETE FROM discord_servers WHERE guild_id = ? AND active = 0").run(guildId);
  }

  get(id: number): Gig | undefined {
    return this.db.prepare(`${selectGigs} WHERE gigs.id = ?`).get(id) as Gig | undefined;
  }

  create(input: NewGig, creator: string): Gig {
    const gig = validateGig(input);
    const now = new Date().toISOString();
    return this.db.prepare(`
      INSERT INTO gigs (band_id, name, status, start_date, end_date, approximate_date,
        country, city, venue, travel_start, travel_end, notes, created_by, created_at, updated_at)
      VALUES ((SELECT id FROM bands WHERE slug = $band), $name, $status, $start, $end,
        $approximate, $country, $city, $venue, $travelStart, $travelEnd, $notes, $creator, $now, $now)
      ${returnedGig}
    `).get({ ...detailsParams(gig), creator, now }) as unknown as Gig;
  }

  update(id: number, version: string, changes: GigChanges): Gig {
    const previous = this.get(id);
    if (!previous || previous.updated_at !== version) throw new LedgerError(outdated);
    const gig = validateGig(changes, previous);
    const now = new Date(Math.max(Date.now(), Date.parse(version) + 1)).toISOString();
    const row = this.db.prepare(`
      UPDATE gigs SET band_id = (SELECT id FROM bands WHERE slug = $band), name = $name,
        status = $status, start_date = $start, end_date = $end, approximate_date = $approximate,
        country = $country, city = $city, venue = $venue, travel_start = $travelStart,
        travel_end = $travelEnd, notes = $notes, updated_at = $now
      WHERE id = $id AND updated_at = $version
      ${returnedGig}
    `).get({ ...detailsParams(gig), id, version, now });
    if (!row) throw new LedgerError(outdated);
    return row as unknown as Gig;
  }

  remove(id: number, version: string): void {
    const result = this.db.prepare("DELETE FROM gigs WHERE id = ? AND updated_at = ?").run(id, version);
    if (result.changes === 0) throw new LedgerError(outdated);
  }

  search(query: string, writableBands?: readonly BandSlug[]): Gig[] {
    const term = query.trim();
    return this.db.prepare(`
      ${selectGigs}
      WHERE ($bands IS NULL OR bands.slug IN (SELECT value FROM json_each($bands)))
        AND (CAST(gigs.id AS TEXT) = $id
          OR instr(lower_text(gigs.name || ' ' || bands.name), $term) > 0 OR $term = '')
      ORDER BY gigs.id DESC LIMIT 25
    `).all({
      id: term.replace(/^#/, ""), term: term.toLowerCase(),
      bands: writableBands ? JSON.stringify(writableBands) : null,
    }) as unknown as Gig[];
  }

  upcoming(band: BandSlug | "all", page: number, today = ledgerToday()): { gigs: Gig[]; hasNext: boolean } {
    const rows = this.db.prepare(`
      ${selectGigs}
      ${upcomingFilter}
      ORDER BY gigs.status, gigs.start_date IS NULL, gigs.start_date,
        gigs.approximate_date IS NULL, gigs.id
      LIMIT $limit OFFSET $offset
    `).all({ band, today, limit: schedulePageSize + 1, offset: page * schedulePageSize }) as unknown as Gig[];
    return { gigs: rows.slice(0, schedulePageSize), hasNext: rows.length > schedulePageSize };
  }

  upcomingCounts(band: BandSlug | "all", today = ledgerToday()): { confirmed: number; unconfirmed: number } {
    return this.db.prepare(`
      SELECT count(*) FILTER (WHERE gigs.status = 'confirmed') AS confirmed,
        count(*) FILTER (WHERE gigs.status = 'unconfirmed') AS unconfirmed
      FROM gigs JOIN bands ON bands.id = gigs.band_id
      ${upcomingFilter}
    `).get({ band, today }) as { confirmed: number; unconfirmed: number };
  }
}

# GigKeeper project design

GigKeeper keeps an upcoming gig ledger for Stormpyre, Victimarum and Seidur. Band members will manage their own band's gigs, and musicians who play in multiple bands will be able to see a combined schedule. Two of the bands use Discord and one uses WhatsApp. The first interface is Discord. A small undead skeleton bookkeeper gives the bot some personality while keeping routine responses clear.

GigKeeper uses Node.js, npm, strict TypeScript and discord.js with native slash commands. Configuration comes from the environment. The planned host is an existing private server running the bot as a standalone Node.js process. The design uses no Docker, separate frontend or HTTP API.

## The Sacred Ledger

The bot opens the SQLite database configured by `GIGKEEPER_DB_PATH`, defaulting to `data/gigkeeper.sqlite` locally. It creates the schema and idempotently seeds Stormpyre, Victimarum and Seidur by slug. Gigs reference band rows by foreign key. Bands and gigs have no Discord guild association. The creator's Discord ID is stored as text and timestamps use UTC. Exact gig dates and travel dates are date-only ISO strings and display in Finnish format. Approximate dates are free text.

Creating a gig takes a band and name. The optional status defaults to Unconfirmed. The saved record links to three prefilled edit forms for identity and status, dates, and location and notes. Optional fields can be cleared, and a record version prevents stale forms or confirmations from overwriting or deleting newer data. Exact dates are validated before switching date modes or writing to the database. Permanent deletion requires explicit confirmation. Cancelling and completing bookings preserves their history. Gig IDs stay stable and are shown as secondary metadata.

The schedule shows current and future confirmed and unconfirmed gigs, grouped by status and sorted by exact date. The end of a multi-day booking determines when it leaves the list. The cutoff is the day in Europe/Helsinki. Approximate and undated bookings remain visible until their status or dates change. Status groups have separate headings and counts across the full schedule. Lists show five records per page and hide paging controls when all bookings fit on one page.

## The Three Houses

The shared ledger has one membership role. A Discord user who belongs to any band can read all schedules and open full booking details with `/gig view`. Membership also grants write access to that band's gigs. A move requires write access to both bands. Global administrators from `GIGKEEPER_ADMIN_IDS` can read and write across all bands and use administration commands at the headquarters identified by `DISCORD_GUILD_ID`.

The additive SQLite schema uses `band_memberships` with a composite primary key of band and Discord user ID, and `discord_servers` with a guild ID, name and active flag. Discord IDs are strings. Existing bands, bookings and booking IDs are preserved. Headquarters is registered automatically. Memberships are granted explicitly and persist independently of guilds and gigs.

Every gig request checks the server and current authorization, including autocomplete and paging. Edit forms and deletion controls are private, owner-bound and version-checked. A revoked membership blocks writes from open forms immediately. Admin commands and confirmations also enforce the headquarters restriction at runtime.

Headquarters gets `/ping`, `/gig` and `/admin`. Other active servers get `/ping` and `/gig`. An administrator verifies the bot has access to a new server and publishes regular guild commands before enabling access. Unregistering a guild disables access first. An inactive row remains while Discord command cleanup is pending so the operation can be retried. Registration is guild-specific and the invite alone does not grant access. See the [README](../README.md) for configuration, command usage and manual verification.

## The Eternal Watch

Milestone VI is split into deployment preparation and actual deployment. The initial v0.1.0 closed beta will run on a dedicated Linux VM on the private host. systemd runs the compiled bot as a dedicated service account and collects logs in journald. The application uses outbound Discord connections. The state and backup directories live outside the repository.

Online snapshots use SQLite's backup API. Snapshots are checked before publication and restore. The bot stops accepting interactions on SIGTERM or SIGINT, drains accepted work and closes the database. Restore requires a stopped bot, coordinates access through a separate SQLite lock file and preserves the previous database before replacing it. The daily timer template leaves retention and the off-server destination to the deployment decision. See the [deployment guide](DEPLOYMENT.md).

## Provisional roadmap

| Milestone | Scope | Progress |
| --- | --- | --- |
| I. The Awakening | Project setup, basic Discord bot and guild-scoped `/ping`. | Manually verified in Discord |
| II. The Sacred Ledger | SQLite storage, gig management, band lists and a combined schedule. | Manually verified in Discord, including refinements |
| III. The Three Houses | Band memberships, headquarters administration and registered Discord servers. | Implemented. Remaining live multi-user and multi-server checks deferred to the closed beta. |
| IV. The Keeper's Duties | Automatic schedule messages and further operational workflows. | Postponed until after initial closed-beta deployment |
| V. The Oracle | Conflict detection and reminders. | Postponed until after initial closed-beta deployment |
| VI. The Eternal Watch | Permanent server deployment. | Part A implemented. Part B deployment and live verification pending. |
| VII. Beyond the Grave | Calendar integration and other extensions. | Planned |

# GigKeeper project design

GigKeeper keeps an upcoming gig ledger for Stormpyre, Victimarum and Seidur. Band members will manage their own band's gigs, and musicians who play in multiple bands will be able to see a combined schedule. Two of the bands use Discord and one uses WhatsApp. The first interface is Discord. A small undead skeleton bookkeeper gives the bot some personality while keeping routine responses clear.

GigKeeper uses Node.js, npm, strict TypeScript and discord.js with native slash commands. Configuration comes from the environment. The planned storage is SQLite, and the planned host is an existing private server running the bot as a standalone Node.js process. The design uses no Docker, separate frontend or HTTP API.

## Provisional roadmap

| Milestone | Scope |
| --- | --- |
| I. The Awakening | Project setup, basic Discord bot and guild-scoped `/ping`. |
| II. The Sacred Ledger | SQLite storage and gig management. |
| III. The Three Houses | Multiple bands and combined schedules. |
| IV. The Keeper's Duties | Permissions and automatic schedule messages. |
| V. The Oracle | Conflict detection and reminders. |
| VI. The Eternal Watch | Permanent server deployment. |
| VII. Beyond the Grave | Calendar integration and other extensions. |

## Planned commands

- `/gig stormpyre`, `/gig victimarum`, and `/gig seidur` to list each band's gigs.
- `/gig all` to show a combined schedule.
- `/gig add`, `/gig edit`, and `/gig remove` to maintain the ledger.

Milestone I implements `/ping` only. Storage, gig and band management, custom permissions, schedules, integrations and deployment infrastructure fall outside this milestone.

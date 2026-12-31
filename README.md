# GigKeeper

[![CI status](https://github.com/JereRan/gigkeeper/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JereRan/gigkeeper/actions/workflows/ci.yml)

GigKeeper is a lightweight Discord bot for keeping track of upcoming gigs for Stormpyre, Victimarum and Seidur. Register a booking as soon as you have a band and an event name, then fill in the details when they arrive.

The bot runs on Node.js with strict TypeScript, discord.js and Node's built-in SQLite module. It receives native Discord slash commands over the Gateway using the standard `Guilds` intent.

## Prerequisites

- Node.js 24.16.0 or a newer Node.js 24 release and npm (developed with npm 11.13.0).
- A Discord account and a test server where you have Manage Server permission.

From the project directory, install the locked dependencies with `npm ci`. On Windows PowerShell, use `npm.cmd` in place of `npm` if script execution policy blocks `npm.ps1`.

## Set up Discord

1. In the [Discord Developer Portal](https://discord.com/developers/applications), select **New Application** and name it GigKeeper. Copy the **Application ID** from **General Information**. Leave **Interactions Endpoint URL** empty so Discord delivers interactions through the Gateway.
2. On the **Bot** page, use **Reset Token** to generate and copy the bot token. Leave the privileged Gateway intents disabled.
3. On the **Installation** page, enable **Guild Install** and select **Discord Provided Link**. Under **Default Install Settings** for **Guild Install**, add the `bot` and `applications.commands` scopes. Grant **Attach Files** in channels where members will use `/gig oispa`. Save the settings.
4. Open the install link, choose **Add to Server**, select your test server and authorize the bot. See the [Discord installation walkthrough](https://docs.discord.com/developers/quick-start/getting-started#setting-up-an-install-link).
5. In Discord, turn on **Developer Mode** under **User Settings → Advanced**. Right-click the test server icon and select **Copy Server ID**.
6. Copy `.env.example` to `.env` and replace the placeholders. On PowerShell, run `Copy-Item .env.example .env`. On macOS or Linux, run `cp .env.example .env`. Keep the token private.

| Variable | Value | Required for |
| --- | --- | --- |
| `DISCORD_TOKEN` | Bot token from the **Bot** page | Running the bot and registering commands |
| `DISCORD_APPLICATION_ID` | Application ID from **General Information** | Registering commands |
| `DISCORD_GUILD_ID` | ID of the existing private server that serves as headquarters | Running the bot and registering commands |
| `GIGKEEPER_ADMIN_IDS` | Comma-separated Discord user IDs for the global administrators | Running the bot and registering commands |
| `GIGKEEPER_DB_PATH` | SQLite file path, defaults to `data/gigkeeper.sqlite` | Optional for local use. Set an absolute path outside the checkout in production. |
| `GIGKEEPER_BACKUP_DIR` | Directory for snapshots and pre-restore backups, defaults to `backups` | Optional for local use. Set an absolute path in production. |

Run npm scripts from the project directory. Environment variables supplied by the shell or host take precedence over values in the local `.env` file. In your existing `.env`, add `GIGKEEPER_ADMIN_IDS` with the project owner's and Olli's Discord user IDs. With Developer Mode enabled, right-click each Discord user and select **Copy User ID**. Use IDs as copied, separated by a comma. Missing or invalid administrator configuration stops startup.

## Start the ledger

1. Reuse the existing bot, private headquarters server and local database. Run `npm run register` to publish `/ping`, `/gig` and `/admin` in headquarters and refresh `/ping` and `/gig` in any other active registered server. The script reports failures per guild. Use it for initial setup and after command definitions change.
2. Run `npm run dev` and wait for GigKeeper to log that it is ready. Node watches the TypeScript source and restarts the bot on changes. Use Ctrl+C to exit.
3. The bot initializes the configured SQLite database on startup and seeds the three bands and headquarters. Existing bookings and IDs are preserved during initialization. Band memberships are granted explicitly. Git ignores the default data and backup directories, database files and SQLite sidecars.

## Access and administration

| Who | Ledger access from registered servers |
| --- | --- |
| Member of at least one band | View every band's gigs and travel details. Create, edit, change status or remove gigs for their own bands. Moving a booking requires membership in both bands. |
| Global administrator | Full ledger access in every registered server and access to `/admin` in headquarters. |
| Everyone else | No ledger access. Discord roles and server membership do not grant GigKeeper permissions. |

Gig and administration replies are private except for successful `/gig oispa` posts. Anyone who can read the channel can see the image. Errors remain private. The member who opened a control owns it, and current access is checked when they use it. Direct messages and unregistered servers are outside the ledger. Revocation applies immediately to future requests and open controls. Previously delivered messages may still be visible to their original recipients.

| Headquarters command | What it does |
| --- | --- |
| `/admin member add` | Select a band and supply either the native **user** option or a **user-id**. Repeat for each band the person belongs to. |
| `/admin member remove` | Select a band and identify the user the same way, then confirm removal. Existing gigs and creator information stay in the ledger. |
| `/admin member list` | Lists band members and configured global administrators. You can filter the membership section by band. Names come from the bot's Discord cache, with IDs as fallback. |
| `/admin server add` | Verifies the bot can access a server and publishes its regular commands before enabling ledger access. |
| `/admin server remove` | Confirms removal, revokes ledger access and clears GigKeeper's guild commands. Headquarters cannot be removed. |
| `/admin server list` | Shows server names, IDs, headquarters and the bot's observed connection status. It also shows any pending command cleanup. |

### Onboard or remove a band server

1. Use the application's existing install link to invite GigKeeper to the band server with the `bot` and `applications.commands` scopes.
2. Copy the server ID and run `/admin server add server-id:<ID>` in headquarters. Once it succeeds, authorized users can use the regular commands in that server. The invite alone grants no ledger access.
3. To remove a server, run `/admin server remove server-id:<ID>` and confirm. If Discord command cleanup fails, ledger access remains revoked. Run the same command again when Discord is reachable and the bot has access. Memberships and gigs are shared across registered servers and survive server removal.

Registration and removal use [Discord's guild command endpoint](https://docs.discord.com/developers/interactions/application-commands#bulk-overwrite-guild-application-commands). A successful dynamic onboarding needs neither a restart nor a separate registration run.

## Commands

| Command | What it does |
| --- | --- |
| `/ping` | Checks that the bot is awake. |
| `/gig add` | Saves a booking with a band and event name. Status, dates, location and notes are optional. The saved card provides edit buttons. |
| `/gig edit` | Search by event name, band or numeric ID and select the gig. Use **Band, name & status**, **Gig & travel dates**, or **Location & notes**. Clear optional fields by removing the existing text. |
| `/gig remove` | Select a gig, review its ID and details, then choose **Permanently delete** or **Keep gig**. Use **Cancelled** for a real booking that fell through. |
| `/gig view` | Search across all bands for a gig and open its details, including travel and notes. |
| `/gig stormpyre`, `/gig victimarum`, `/gig seidur` | Show the selected band's upcoming bookings. |
| `/gig oispa` | Oispa kaljaa. Posts only the bundled `assets/OISPAKALJAA.webp` publicly. Requires a band membership or global administrator access in a registered server and **Attach Files** for the bot. |
| `/gig all` | Shows the combined schedule with the band on each booking. Use **Previous** and **Next** when more pages are available. |

Enter exact gig and travel dates as `YYYY-MM-DD`. GigKeeper displays them as `DD.MM.YYYY`. An invalid date is reported by field and the whole submission is rejected. A gig end date requires a start date. If both travel dates are present, the end must be on or after the start. Use **Approximate date** for free text such as `September 2027`, or leave all gig dates blank for **Date TBD**. Entering exact gig dates clears the old approximate date and entering a new approximate date clears the old exact gig dates. To remove an exact range entirely, clear both its start and end.

Bookings default to 🟡 **Unconfirmed**. You can also select 🟢 **Confirmed**, 🔴 **Cancelled** or ⚪ **Completed** when adding or editing a gig. Upcoming lists show confirmed bookings first, then unconfirmed. Schedule and group counts cover all matching bookings across pages. Event names head each entry and IDs appear in the metadata. IDs stay stable and deletions can leave gaps. Within each group, exact dates sort chronologically, followed by approximate dates and then undated gigs. The filter uses the final performance date and the current calendar date in Europe/Helsinki. Approximate text is displayed as entered and has no calendar ordering or expiry. Cancelled, completed and past bookings stay searchable through edit and remove.

## Test and run the compiled bot

```sh
npm run typecheck
npm test
npm run build
npm start
```

Automated tests use in-memory or temporary SQLite databases and offline Discord interaction fixtures. `npm start` runs the compiled JavaScript in `dist/` with the same configuration and access checks as `npm run dev`.

The [CI workflow](.github/workflows/ci.yml) runs on pushes to `main`, pull requests targeting `main`, and manual dispatch from the Actions tab. It uses GitHub-hosted Ubuntu with Node.js 24 to run `npm ci`, type checking, the offline test suite, and the production build. It uses read-only repository access and cancels superseded runs for the same branch or pull request. CI requires no Discord credentials or production data.

## Database maintenance

Build first with `npm run build`. Use the same `GIGKEEPER_DB_PATH` for the bot, registration and maintenance.

| Command | What it does |
| --- | --- |
| `npm run db:backup` | Takes a verified SQLite snapshot while the bot can continue running, then prints the timestamped filename. |
| `npm run db:check -- "<snapshot path>"` | Checks a standalone backup's SQLite integrity, foreign keys and ledger tables. |
| `npm run db:restore -- "<snapshot path>" --confirm-stopped` | With the bot stopped, checks the snapshot, backs up the current database if present, and restores to the configured path. |

See the [deployment guide](docs/DEPLOYMENT.md) for Ubuntu setup, systemd templates, backup scheduling, updates and rollback. Milestone VI Part A is implemented. Part B covers the actual VM deployment and live verification.

### Manual Discord test

1. Register commands in the existing development guild and start the bot. Run `/ping` and expect **The Keeper has awakened!**
2. Run `/gig add` with Stormpyre and a test event name only. Check for **Unconfirmed**, **Date TBD**, a gig ID and edit buttons.
3. Run `/gig add` for Victimarum with **Confirmed**, future exact dates, location, travel dates and notes. Add a Seidur gig with an approximate date. Check the status indicators, Finnish date formatting and saved details.
4. In both `/gig add` and the **Gig & travel dates** edit form, try a badly formatted date and an impossible date in each exact date field. Each response should identify the field, and reopening the record should show that the rejected edit saved nothing. Try a reversed range, clear an optional end date, and switch between exact and approximate dates.
5. Run `/gig stormpyre`, `/gig victimarum`, `/gig seidur` and `/gig all`. Check total and group counts, event names, secondary IDs, and band labels. A single page should omit paging controls. Add enough records to exceed five results and try both page buttons. Set test gigs to Cancelled and Completed, then verify they disappear from schedules but remain searchable in `/gig edit`.
6. Restart the bot and verify the test records are still searchable.
7. Run `/gig remove`, inspect the selected gig and choose **Keep gig**. Run it again for an unwanted test record and choose **Permanently delete**. Verify that only the deleted record disappears from autocomplete.

Milestone I and Milestone II, including the Sacred Ledger refinements, were manually verified in Discord.

### Manually verify The Three Houses

1. Configure the two administrator IDs, run `npm run register`, start the bot and check `/ping` and `/admin server list` in headquarters.
2. With a non-admin test account, verify that `/gig all` and gig creation are denied before it has a membership. Verify that `/admin` is denied even after granting membership.
3. Grant Victimarum membership with `/admin member add` using the user selector. Repeat to check the duplicate response and run `/admin member list` with and without a band filter. Use a manual ID for a second membership.
4. As that member, open all three band schedules, `/gig all` and a Stormpyre record through `/gig view`. Verify that the combined view includes all bands with upcoming gigs. Verify that add, edit and remove suggestions are limited to writable bands and that manually entering an unwritable ID or band is denied. Test changing a booking's band with and without destination membership.
5. As the member, open a gig edit form and a removal confirmation for one band. From the admin account, confirm `/admin member remove` for that band, then submit the open controls. Verify both are rejected. Revoke the final membership and try an open schedule's **Next** button. Confirm the original gigs still exist.
6. Invite the bot to a second test server. Add it through headquarters and verify `/ping`, `/gig all` and `/gig view` there with an authorized account. Verify `/admin` is absent, unregistered servers and direct messages provide no ledger access, and headquarters cannot be removed.
7. Remove the second server through headquarters. Verify commands disappear and an already-open gig control cannot reveal new details there. Check the same ledger in headquarters and restart to verify saved memberships and server registrations persist.

Milestone III's remaining live multi-user permission and multi-server checks are pending for the closed beta.

See the [project design](docs/PROJECT_DESIGN.md) for the provisional roadmap.

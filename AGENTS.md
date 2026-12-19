# Working on GigKeeper

- Use Node.js 24, npm, strict TypeScript, discord.js and native Discord slash commands. Maintain `package-lock.json` alongside dependency changes and verify a clean install with `npm ci`.
- Use Node's ESM conventions and explicit `.ts` extensions for local source imports. Use erasable TypeScript syntax so the development and registration scripts run directly under Node. The production build rewrites those extensions to `.js`.
- Keep the Gateway intents and Discord permissions limited to the feature's needs. Use guild-specific commands. The registration script refreshes headquarters and active registered servers, and server administration handles live onboarding and removal.
- Keep secrets in the environment and dummy values in `.env.example`. Avoid logging credentials or raw Discord request details. Keep local database files and build output out of version control.
- Implement small, independently testable milestones. Keep the bot readable and avoid speculative features and abstractions. Use cross-platform npm scripts when practical and keep README instructions synchronized with behavior.
- Use Node's synchronous SQLite API with foreign keys and parameterized statements. Keep SQLite and gig validation independent of Discord. The database lives at `data/gigkeeper.sqlite` and initializes on startup. Keep band slugs stable and resolve band IDs from the database.
- Keep date-only values in `YYYY-MM-DD` and Discord snowflakes as strings. Use Europe/Helsinki for the booking-day cutoff and display exact dates in Finnish format. Preserve cancelled and completed bookings unless a user explicitly confirms permanent deletion.
- Treat `DISCORD_GUILD_ID` as headquarters and `GIGKEEPER_ADMIN_IDS` as the global administrator allowlist. Check headquarters and administrator status for every admin command and control. In registered guilds, any band membership grants cross-band reads. Require membership in the original and destination bands for a move, with a global administrator override.
- Keep gig and admin replies ephemeral, enforce control ownership, and recheck current permissions when using follow-up interactions. Protect writes against stale forms and disable mentions for user-provided text. Revoke server access before Discord command cleanup.
- The bot runs as a standalone Node.js process without Docker, a separate frontend or an HTTP API. The intended host is an existing private server.
- Keep responses clear and use the undead bookkeeper personality sparingly. Check the [project design](docs/PROJECT_DESIGN.md) for milestone scope.
- Run `npm run typecheck`, `npm test` and `npm run build` before handing off changes. Use isolated temporary or in-memory databases in tests. Report whether a live Discord test was performed.
- Do not commit or push automatically.

# Working on GigKeeper

- Use Node.js 24, npm, strict TypeScript, discord.js and native Discord slash commands. Maintain `package-lock.json` alongside dependency changes and verify a clean install with `npm ci`.
- Use Node's ESM conventions and explicit `.ts` extensions for local source imports. Use erasable TypeScript syntax so the development and registration scripts run directly under Node. The production build rewrites those extensions to `.js`.
- Keep the Gateway intents and Discord permissions limited to the feature's needs. Register test commands explicitly with `npm run register`. Keep the registered command definition and interaction handler in sync.
- Keep secrets in the environment and dummy values in `.env.example`. Avoid logging credentials or raw Discord request details. Keep local database files and build output out of version control.
- Implement small, independently testable milestones. Keep the bot readable and avoid speculative features and abstractions. Use cross-platform npm scripts when practical and keep README instructions synchronized with behavior.
- Plan for SQLite when persistence enters scope. The bot runs as a standalone Node.js process without Docker, a separate frontend or an HTTP API. The intended host is an existing private server.
- Keep responses clear and use the undead bookkeeper personality sparingly. Check the [project design](docs/PROJECT_DESIGN.md) for milestone scope.
- Run `npm run typecheck` and `npm run build` before handing off changes. Report whether a live Discord test was performed.
- Do not commit or push automatically.

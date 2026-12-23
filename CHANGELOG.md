# Changelog

All notable changes to LifeTrack. Versions follow `MAJOR.MINOR.PATCH` (`apps/mobile/app.config.ts` `version`, mirrored in `apps/web/package.json`);
store build numbers are auto-incremented by EAS. Releases raise the patch number automatically (see `docs/DEPLOYMENT.md`, Versioning). Add new entries under **Unreleased** in every pull request.

## [Unreleased]

See `docs/UX_AUDIT.md` for the full audit behind these changes, and `docs/DESIGN_SYSTEM.md` for the design and motion system.

### Added (Calendar on the phone)
**More → Calendar**: a month with coloured dots and a list of the chosen day, with tasks, events, interviews, reminders and deadlines. Create, edit and delete events (all-day or timed, repeating, with alerts, colour, category, location, notes and a linked record) and dated tasks; a repeating event asks **this**, **this and following** or **all**, with the web's rules. Today's events now appear on the phone's home agenda and in Upcoming without counting towards "done". The form and label code moved from the web to shared packages; the web behaves as before. On the phone, clearing the date of a task that has a time of day now clears the time too. No migration, no new dependency.

### Added (MCP server: more things a connected app can record)
Nine write tools: drinks of water (add and change), steps, weight, mood and wellbeing, workouts, job applications, changing a logged night, adding and rescheduling habits, and moving or editing tasks (with a time of day). All are off until allowed per connection in **Settings → Integrations → MCP Server**. No migration; **redeploy the MCP server**.

### Added (MCP server: use your data from other AI apps)
A separate Node server (`apps/mcp-server`) lets an AI client you choose (ChatGPT Business or Enterprise/Edu, Claude, MCP Inspector and others) read and, if you allow it, change your own data: 38 tools, 6 resources and 6 prompts over Streamable HTTP, with its own OAuth sign-in or an access token. **Settings → Integrations → MCP Server** (web) holds the off-by-default switch, per-tool permissions (read only at first), tokens and an activity log. Money changes are previewed and confirmed; locked modules stay closed. **Run `0040_mcp_server.sql`** and host the server separately. Not yet tried against a real Supabase project or ChatGPT. Setup: `docs/MCP.md`.

### Fixed (motion polish, web)
The Dashboard appears before its cards are built, so arriving on it no longer freezes for a moment. Deleting the last task of a Planner section now animates, and a day with only overdue work shows "Nothing planned" instead of an empty card. No migration.

### Changed (motion, web and phone)
Cards now arrive one after another; ticking a task or habit throws sparks and draws the strike-through; finished streaks and goals get a bigger celebration; numbers, bars and charts grow into place; lists animate add and delete. All of it stays off with "Reduce motion", which the phone now also reads from the account setting. No new dependency, no migration.
### Fixed (December 2026 bug hunt)
No migration. **Redeploy `run-automations`**, or the report fix below does not reach the server job.

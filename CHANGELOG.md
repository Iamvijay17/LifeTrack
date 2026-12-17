# Changelog

All notable changes to LifeTrack. Versions follow `MAJOR.MINOR.PATCH` (`apps/mobile/app.config.ts` `version`, mirrored in `apps/web/package.json`);
store build numbers are auto-incremented by EAS. Releases raise the patch number automatically (see `docs/DEPLOYMENT.md`, Versioning). Add new entries under **Unreleased** in every pull request.

## [Unreleased]
See `docs/UX_AUDIT.md` for the full audit behind these changes, and `docs/DESIGN_SYSTEM.md` for the design and motion system.

### Fixed (water total: Health and Nutrition agree)
No migration.

- The logged drinks now count on every day that has them: a day's water in Sleep & Health and in Food & Nutrition (web and phone) is never less than its drinks. A daily log that says less is refused with the way to fix it, and deleting a day's log keeps the drinks' water. Water typed on top of drinks, and days with only a typed total, are unchanged.

### Fixed (December 2026 bug hunt)
No migration. **Redeploy `run-automations`**, or the report fix below does not reach the server job.

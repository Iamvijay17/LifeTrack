# Changelog

All notable changes to LifeTrack. Versions follow `MAJOR.MINOR.PATCH` (`apps/mobile/app.config.ts` `version`, mirrored in `apps/web/package.json`);
store build numbers are auto-incremented by EAS. Releases raise the patch number automatically (see `docs/DEPLOYMENT.md`, Versioning). Add new entries under **Unreleased** in every pull request.

## [Unreleased]
See `docs/UX_AUDIT.md` for the full audit behind these changes, and `docs/DESIGN_SYSTEM.md` for the design and motion system.

### Fixed (motion polish, web)
The Dashboard appears before its cards are built, so arriving on it no longer freezes for a moment. Deleting the last task of a Planner section now animates, and a day with only overdue work shows "Nothing planned" instead of an empty card. No migration.

### Changed (motion, web and phone)
Cards now arrive one after another; ticking a task or habit throws sparks and draws the strike-through; finished streaks and goals get a bigger celebration; numbers, bars and charts grow into place; lists animate add and delete. All of it stays off with "Reduce motion", which the phone now also reads from the account setting. No new dependency, no migration.
### Fixed (December 2026 bug hunt)
No migration. **Redeploy `run-automations`**, or the report fix below does not reach the server job.

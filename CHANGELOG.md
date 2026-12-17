# Changelog

All notable changes to LifeTrack. Versions follow `MAJOR.MINOR.PATCH` (`apps/mobile/app.config.ts` `version`, mirrored in `apps/web/package.json`);
store build numbers are auto-incremented by EAS. Releases raise the patch number automatically (see `docs/DEPLOYMENT.md`, Versioning). Add new entries under **Unreleased** in every pull request.

## [Unreleased]
See `docs/UX_AUDIT.md` for the full audit behind these changes, and `docs/DESIGN_SYSTEM.md` for the design and motion system.

### Added (Today view)
No migration. Web only.

- A new **Today** page (`/today`, in the menu under Overview): overdue tasks and reminders first, then the day's events, tasks, habits and reminders. Tasks, habits and reminders are ticked off in place, with Undo where it is safe.

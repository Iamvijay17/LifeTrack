# Changelog

All notable changes to LifeTrack. Versions follow `MAJOR.MINOR.PATCH` (`apps/mobile/app.config.ts` `version`, mirrored in `apps/web/package.json`);
store build numbers are auto-incremented by EAS. Releases raise the patch number automatically (see `docs/DEPLOYMENT.md`, Versioning). Add new entries under **Unreleased** in every pull request.

## [Unreleased]
See `docs/UX_AUDIT.md` for the full audit behind these changes, and `docs/DESIGN_SYSTEM.md` for the design and motion system.

### Added (health triggers in Automation Studio)
- A routine can start from a short night ("sleep under N hours") or from water being below your goal by a chosen time, with two templates. Nothing starts from a value that was not logged, and nothing runs while Health is locked. No migration. **Redeploy `run-automations`** for these to run with the app closed.

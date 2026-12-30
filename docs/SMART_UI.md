# Smart UI: banners, announcements and setup help

One banner slot, at the top of each page of the web app and of each phone tab, a "what is missing" engine behind it, an announcements table an administrator
manages, and the notification centre and preferences it links into. Web and phone share the rules (`packages/core`) and the account's saved state.

## What it does

- **One calm banner at a time.** Candidates come from four sources: missing setup details, announcements, signals from the person's own data
  (important unread notifications, high-priority tasks due today or tomorrow, a goal due within 7 days, a goal behind pace or overdue) and one-off
  local messages ("Your profile is complete"). The engine (`selectBanners`) keeps the loudest tier only (critical > warning > info/success > promo),
  one banner per group, at most 3, shown as a carousel when there is more than one.
- **It does not push a page down that is in use.** The choice is made some seconds after the app has opened. The banner then comes with the next page (or
  tab) the person opens, or while the app is out of sight (`slotOpen` in `banners.js`). A critical notice and a local message do not wait.
- **Overdue tasks.** The morning notification about them becomes a banner counted from the tasks as they are now, with a task that comes back every day
  named once (`overdueLine`). On the web its button is "Plan them" (Smart Recovery). It stays away from the Planner and Smart Recovery, which show the
  tasks themselves, and any banner drops a button that leads to the page you are on.
- **Missing information.** Setup sections: profile (name), routine (wake, bedtime), finance (monthly budget), fitness (weight), career (a Career goal).
  One open section raises a banner naming exactly what is missing; several raise ONE checklist banner. "Add now" opens a sheet/dialog with only the
  missing fields, validates, saves through the normal data layer and the banner leaves by itself because the rules now find nothing missing.
  "Don't ask again" records a skip per field; a skipped field never raises a banner again, and the checklist's "Ask me again" undoes it.
- **Nothing for new accounts.** Accounts under 1 day old get no setup banners and no release notes (they are baselined to the current version), and the
  web app says nothing during the guided onboarding.
- **Announcements.** Rows in `announcements` (migration 0037): kind, title, body, icon or built-in illustration, two buttons, start/end, priority,
  audience (web/mobile, minimum account age, app version, rollout percentage, onboarded only), frequency limits. No promotional text lives in a page.
- **Display intelligence.** Priority, de-duplication by key, per-person dismissal with a return date (`dismiss_days`), expiry, impression and cooldown
  limits, opt-out of promotions/tips, and a single dialog slot (`overlays`) so two dialogs never open at once.
- **What's new.** `RELEASE_NOTES` in `packages/core/src/whatsNew.js`; the newest entry the app contains and the person has not seen is offered once.
  Add an entry with each release worth mentioning (newest first). The current entry is **2.9.18**.
- **Notification centre.** Reused as it was (all/unread, categories, history, deep links, preferences). The phone's inbox gained All/Unread and
  category filters; both apps got the "Announcements & tips" preferences.

## Where things live

| Area | Files |
| --- | --- |
| Rules (pure, shared) | `packages/core/src/{banners,bannerSources,bannerStore,setupCompletion,whatsNew,overlays}.js` |
| Database | `supabase/migrations/0037_smart_banners.sql` (+ `setup-all.sql`), tests `supabase/tests/pglite/smartBanners.test.ts` |
| Web | `apps/web/src/features/smart/*`, admin page `features/system/AnnouncementsAdmin.jsx` (System health → Announcements) |
| Phone | `apps/mobile/src/features/smart/*`, `BannerSlot` at the top of the five tab screens, `SmartUiHost` in `app/(app)/_layout.tsx` |

Reusable pieces (same names on the web, in `features/smart/index.js`): GlobalBanner, BannerCarousel, NotificationCenter, NotificationItem,
MissingInfoModal, ProfileCompletionWidget, ContextualTooltip, SmartToast, SetupChecklist, WhatsNewModal.

## Data

- `user_settings.banner_state` (jsonb, ≤ 64 KB, shape-checked): dismissed, seen, skipped, tips, whatsnew, prefs. Merged across devices by a commutative,
  idempotent merge (`mergeBannerState`), so two devices never undo each other. Kept locally too (localStorage on the web, AsyncStorage on the phone,
  per account), so everything works offline and before the migration is run.
- `announcements`: RLS on and forced. Everyone signed in reads live rows; only `is_platform_admin()` writes. In the realtime publication.

## Adding an announcement

System health → Announcements (platform admins only): fill in the form, watch the live preview, save. It reaches both apps within seconds
(realtime) or at the next refresh (10 minutes / foreground). Switch it off or set an end date to retire it.

## Before this works for real

1. **Run migration 0037** on the Supabase project. Until then banners work from the local copy, announcements are simply empty and the account copy
   of dismissals is not saved.
2. Ship the web and phone builds together (they share the saved state).
3. Not verified: a real Supabase run of 0037 or its RLS (tested in PGlite only), the phone on a device or emulator, and a browser (Playwright) flow.

## Traps

- `selectBanners` and the setup rules treat "not loaded yet" as "say nothing": `ready` must be true before a setup banner may appear.
- A table that is module-locked is excluded from completion, so a locked Finance never asks for a budget.
- Core files import each other without extensions; the Edge Function copies (`supabase/functions/_shared`) are generated: run
  `node scripts/sync-function-core.mjs` after changing `packages/data/src/errors.js` or other shared files.
- Module-level stores (feed, local banners, modal) persist between tests: clear them in `beforeEach` (`clearLocalBanners`, `publishFeed`).
- React Native Testing Library v14 is async: `await render(...)` and `await fireEvent...`.

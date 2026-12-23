# Time Audit

A 24-hour time log. You record blocks of time (with a timer, or after the fact), and the app shows where the day went, how a week or month adds up, and how a period compares with the one before. Web: `/time`. Phone: More → Time Audit.

## What it does

| Feature | Where |
| --- | --- |
| Timer: start, stop (one runs at a time) | web and phone, top of the page |
| Manual entry: date, start, end, category, note; a block may cross midnight | Add time (web dialog, phone sheet) |
| Edit and delete entries; log a gap from the day list with its times prefilled | Day tab |
| Day figures: tracked, productive, other tracked, sleep, work, study, not logged, left today | Day tab |
| 24-hour bar: logged blocks in category colour, un-logged gaps hatched and outlined, rest of today empty | Day tab |
| Split by category (donut on the web) | Day tab |
| Week and Month: day-by-day stacked hours, week-by-week averages, categories ranked | Week / Month tabs (phone: "This week" card) |
| Compare: today vs yesterday, this week vs last week, this month vs last month | Compare tab (web) |
| Your own categories (name, colour, productive or not), archive, delete when unused | Categories (web) |
| CSV of the whole log, CSV and PDF of a week or month | web |
| Backup / restore, "Data export" CSV list, local (offline demo) backend | web |

## Rules that keep the numbers honest

- **Tracked and not-logged time are separate.** Time nobody logged is never called wasted, never counted as "non-productive" and never guessed. It is shown as "Not logged", hatched on the bar.
- **No data is not zero.** A day with no entries shows a dash. A week or month average uses only the days that have entries. In a comparison a period with no entries is "n/a", and no change is reported against it. Figures are per logged day, so a half-logged week is not shown as a drop.
- **Sleep is its own figure.** It is neither productive nor "other tracked".
- **Productivity %** is productive time as a share of logged *awake* time (tracked minus sleep). It is blank when nothing awake was logged.
- **A day is a local day** in the time zone from Settings. A block that crosses midnight is cut at midnight and each day gets its part, so no minute is counted twice or lost. A day on a daylight-saving change is 23 or 25 hours long.
- **No two entries share time.** Touching (10:00 end, 10:00 start) is fine. A clash is refused with a sentence naming the entry in the way, and when part of the new block is free the form offers "Shorten to the free time". Nothing else is changed behind your back. The same rule is enforced by the database.
- **One timer at a time.** Starting a second is refused; it is never stopped silently. A timer that is stopped is cut at the start of the next entry and at 24 hours (a forgotten timer). A timer stopped in the same second it started is removed instead of saved as an empty block.
- The log records what happened: an entry cannot start or end in the future.

## Data

Migration `supabase/migrations/0036_time_audit_routines.sql` (shared with Routine Automation's columns).

- `time_categories(id, user_id, name, color, productive, archived, …)`: your own categories. Unique per person by lower-cased name. The nine built-in categories live in code (`BUILTIN_CATEGORIES` in `packages/core/src/timeAudit.js`).
- `time_entries(id, user_id, category, custom_category_id, start_at, end_at, note, source, …)`:
  - `end_at` null means the timer is running; `start_at`/`end_at` are instants (`timestamptz`).
  - checks: end after start; at most 24 hours; `category = 'custom'` exactly when `custom_category_id` is set; note up to 500 characters; source `manual` or `timer`.
  - `custom_category_id` is `ON DELETE RESTRICT`: a category in use can only be archived.
  - trigger `time_entries_no_overlap` (serialised per person with an advisory lock) refuses overlaps with SQLSTATE `23P01`; a running timer counts as busy until now. The unique index `time_entries_one_running_uq` allows one running timer per person.
  - RLS: owner only (`owner_all`), plus the same-owner guard on the category link, realtime on.
- Feature flags `module.time_audit` and `module.then_now` (both on by default; the first hides `/time` and its menu entry when switched off).

Registered like every other table: `packages/constants` (TABLES, DEFAULTS, UNIQUES, CONFLICT_KEYS), `packages/schemas` (zod), `packages/data` (error mapping for `23P01`, memory test double with the overlap and restrict rules), the web local backend (`localCore.js`), backup, CSV export list and the pglite RLS fixtures.

## Code map

| Piece | File |
| --- | --- |
| Rules (categories, validation, overlaps, day/range summaries, comparisons, CSV rows) | `packages/core/src/timeAudit.js` |
| Writes (save entry, timer, categories) | `packages/data/src/timeAudit.js`, exposed through `createApi` |
| Web page and parts | `apps/web/src/features/time/` |
| Phone screen and parts | `apps/mobile/app/(app)/module/time.tsx`, `apps/mobile/src/features/time/` |
| Tests | `packages/core/tests/timeAudit.test.js`, `packages/data/tests/timeAudit.test.js`, `apps/web/tests/timeAudit*.test.js(x)`, `apps/mobile/tests-rn/timeAudit.test.tsx` (and the Time Audit row of `screens.test.tsx`), `supabase/tests/pglite/timeAudit.test.ts` |

## Limits (known)

- **Built-in categories are fixed.** Their names, colours and productive flags are in code and cannot be changed per person. Only your own categories can be productive or not.
- **All rows are loaded.** Like the other modules, the store loads the whole of `time_entries` and works on it in the browser or phone. A person who logs many entries a day for years will feel it; there is no paging yet.
- **Overlap checks use the loaded rows first.** The database is the final judge, so a clash made on another device is refused with "That time was just logged somewhere else" after a refresh. Writes made while offline go through the offline queue; how that queue treats a refused overlap was not tested.
- **Restoring a backup merges by id.** Entries that overlap one already in the account (under a different id) are refused by the overlap rule, and the import then stops at that table with the usual message. Categories are matched by name.
- **The phone has no Compare tab and no category manager yet.** Its timer and entry sheet can use categories created on the web. Week is a card on the Day screen; Month is web only. No CSV/PDF export on the phone.
- **Phone: no donut, no drag on the timeline.** Tapping a block edits it.
- A timer running across several days is shown up to now on each day it touches; stopping it cuts it at 24 hours.
- Times are shown in 24-hour form on the web; the phone follows the time format chosen in Settings.
- Not verified on a real device or against a live Supabase project: the migration was exercised on PGlite (the same SQL engine family) and the screens through jsdom and jest-expo, not on hardware.

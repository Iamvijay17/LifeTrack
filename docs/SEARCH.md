# Global search & data explorer

`/search` finds anything the signed-in person has saved, in one place. No AI and no paid service: it is plain database text search.

## What is searched
Tasks, goals, habits, transactions (expenses, income, savings), workouts, study sessions (named after their topic), calendar events, notes, journal entries,
job applications, reminders, food log and learning topics. The list lives in `packages/core/src/globalSearch.js` (`SOURCES`) and is mirrored by the SQL function.

## How a query works
- Words are all required (in the title or the text, any order); `"quoted words"` must appear together.
- Rank: exact title 100, title starts with it 85, a word starts with it 70, contains 55, every word in the title 40, text only 20. Ties go to the newer record.
- Filters narrow the result: module, date range (the record's own date: due date, transaction date, workout date, event start, …), status or type, category, priority. A kind with no such field is left out when that filter is used.
- With no text, any filter browses the data, newest first.
- Sorting: most relevant, newest, oldest. Paging: 20 per page, up to 50 in the API.

## Where the work happens
- **Supabase:** `public.global_search(...)` (migration `0022_global_search.sql`) — one round trip, `SECURITY INVOKER`, so row-level security and the module locks decide what it sees, plus an explicit `user_id = auth.uid()` on every branch. `pg_trgm` indexes are created when the extension is available; `(user_id, updated_at / date)` indexes support newest/oldest and the date filter.
- **In-browser dev backend:** `searchRows` runs the same rules over the local tables (and also ignores accents).
- The SQL does not fold accents; the in-browser search does.

## Page
`apps/web/src/features/search/`. The address is the state (`q`, `m`, `st`, `cat`, `pr`, `from`, `to`, `sort`, `page`). Each result is a real link to the record's page
(`/notes?note=<id>`, `/jobs?app=<id>`, planner and calendar by date, finance by month, otherwise the module's page). Recent searches and recently viewed records are kept per
account in this browser (`lifetrack:search:queries:<uid>`, `lifetrack:recents:<uid>`, shared with the command palette). Locked modules are left out and the page says so.

## Phone app
`apps/mobile/src/features/search/` (screen `/module/search`, from the More list and the Dashboard header) calls the same `global_search` function and uses the same shared rules.
It asks for the best 50 matches in one request and groups them by type; there are no filters, sorting or paging. Recent searches stay on the phone, per account (`lifetrack:search:queries:<uid>`), and are wiped on sign-out.

A result opens its module with that record's own sheet on it, the one a tap in the module's list opens, so closing it leaves the person in the module, and Back returns to the results:

| Kind | Opens | Under it |
| --- | --- | --- |
| Task, habit | its actions | Planner on its due date (today without one); Habits, with archived ones shown if it is archived |
| Transaction | its actions | Finance overview on its month, filters cleared |
| Goal | its actions | Active or History |
| Note | the note | Notes |
| Job application | its details | Pipeline |
| Event | its details | Calendar on its local day; a repeating event on its first time that was not cancelled |
| Workout | its actions | History, with its sets unfolded |
| Study session, topic | its actions | Sessions, Topics |
| Reminder, food log | its actions | Reminders; that day's meals |
| Journal entry | no sheet: it is written on its day | Journal on that day |
| Study session still running | no sheet: it is the timer | Learning overview |

How it works, for any new kind or link:
- The route carries the record: `?open=<kind>:<id>` (`withRecord` in `src/lib/deepLinks.ts`). Search adds it to every result; `webLinkToRoute` adds it for web links that name a record
  (`/notes?note=`, `/jobs?app=`), so notifications and the calendar's "Open …" button get it too. The Dashboard's Today and Upcoming rows use it as well (`src/features/dashboard/links.ts`),
  also for bills and other repeating transactions, which the search does not cover, and with `on=<date>` for one day of a repeating event. An id that is not a UUID is ignored.
- The screen calls `useOpenRecord` (`src/hooks/useOpenRecord.ts`) once, with its rows and what to do for each kind. The hook clears the parameter as it uses it, so nothing but a new tap opens the sheet again.
- Only rows the server has confirmed are opened, never the copy saved on the phone (an edit form on it would put old values back). A record that is not in memory is looked for on the server before the module says it no longer exists.

## Not covered
Exercise catalog, foods database, health logs and body measurements; opening a record straight to its row on web pages that have no deep link for it.

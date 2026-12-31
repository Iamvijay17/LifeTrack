# Offline-first & smart sync (web and phone)

Web: implemented Nov 24 2026. Phone: everyday changes wait for a connection since Dec 24 2026, with the same queue and the same conflict rules, and without an app lock
the app opens without a connection too; what is different there is in [The phone app](#the-phone-app). No new services, no paid dependencies, no AI. The only new package is `fake-indexeddb` (dev dependency, tests only).

## What the person gets

This part and the next ones describe the web.

- Install the app (already existed: `lib/install.js`, manifest, shortcuts) and open **any page they have opened before with no connection**, as long as the app stays open (see [Limits](#limits-be-aware)).
- Lists and screens show the **last data from the server** (kept encrypted on the device) with a banner saying changes are saved on the device.
- Create, edit and delete work offline for every table written through the data store (tasks, habits, notes, finance, health, goals, jobs, calendar, and so on). Changes are queued and sent when the connection returns.
- **Sync pill** in the header (only appears when something is waiting, offline, signing in, or needs attention) and a **Sync Center** dialog listing each waiting change, with Try again / Discard for failures and a side-by-side chooser for conflicts.
- Nothing is lost silently, nothing newer on the server is overwritten silently.

## Architecture (what was inspected, what was added)

Existing: Supabase is the source of truth. `hooks/store.js` is an in-memory cache with optimistic writes; `@lifetrack/data` adapters (Supabase, and an in-browser dev adapter) do the I/O; RLS enforces ownership and module locks; every table has a server-owned `updated_at` (trigger `set_updated_at`); inserts already carried client-made UUIDs.

The queue and the engine are in `packages/data` since December 2026 (they were the web's own), so that both apps follow the same rules. What is left in
`apps/web/src/sync/` is where the web keeps things and when it sends them:

| File | Role |
| --- | --- |
| `packages/core/src/offlineSync.js` | Pure rules: error classification, backoff, queue merging, waiting changes laid over rows, conflict planning, per-field resolution |
| `packages/core/src/offlineDescribe.js` | A waiting change in plain words, for the Sync Center |
| `packages/data/src/offlineQueue.js` | The queue: what waits, in which order, what has to go behind what, whose it is. The app gives it a `disk` (read, write, erase, wipe) |
| `packages/data/src/offlineEngine.js` | Sends the queue in order; retry, backoff, conflicts, resolution. The app gives it the adapter, "am I online", "is this table open" |
| `idb.js` | Tiny IndexedDB wrapper (4 stores: keys, snapshots, outbox, meta) |
| `vault.js` | AES-GCM encryption at rest, non-extractable key held in IndexedDB |
| `snapshots.js` | Encrypted read cache, per user and table |
| `outbox.js` | This browser's queue: encrypted in IndexedDB, shared between tabs (BroadcastChannel) |
| `index.js` | Front door used by the store and the UI (`useSyncStatus`, `useQueue`, actions); starts the engine and says when to send |
| `components/sync/SyncCenter.jsx` | Sync Center dialog (arrives with `AfterFirstPaint`); `syncCenterState.js` opens it from anywhere |
| `components/layout/StatusIndicators.jsx` | `SyncPill`, updated offline banner |
| `public/sw-sync.js` | Service-worker Background Sync hook (wakes open windows only) |

Changed: `hooks/store.js` (queue instead of roll back on connection loss, overlay on refresh, hydrate on failed first load), `hooks/useAuth.jsx` (start/stop, wipe cache on sign-out), `features/security/SecurityProvider.jsx` (wipe cache on lock and on module-lock change), `AppShell.jsx`, `vite.config.js`, both data adapters.

## How each requirement is met

1. **PWA / installability** – existed; unchanged and verified (manifest, icons, shortcuts, `beforeinstallprompt` button).
2. **Service worker caching** – precache of the whole shell (163 entries: every route chunk, CSS, fonts, icons) with `navigateFallback`; exercise photos cache-first on first view; exercise catalog stale-while-revalidate; **Supabase API is `NetworkOnly`**; outdated caches cleaned up; auto-update retained. An open tab changes to a new version when it is out of sight or has not been touched for a minute, and never while a dialog is open, something is typed in or a change is not on the device yet (`lib/newVersion.js`). A reload after a missing file keeps the cached app when the server does not answer (`lib/chunkReload.js`).
3. **Offline access to loaded pages** – shell from the precache, data from the encrypted per-table snapshot (`load()` falls back to it on a connection failure and lays waiting changes over it). Verified with the server stopped (see testing).
4. **Local storage of changes** – IndexedDB outbox, encrypted, survives reload/restart, shared across tabs.
5. **Reliable queue** – strict order per row; a failing or conflicting change blocks only later changes to the same row; one request for a burst of edits to one row (coalescing); a row created and deleted offline never reaches the server; deletes of rows already gone count as done.
   - **What goes behind what** (`createLine` in `offlineQueue.js`): a change waits for an earlier one about the same row, about the same unique key (a habit has one log a day, whatever its id) or that makes a row it mentions (a note about a task made offline). A delete also waits for the ones that point to the row, or did until then: sent first, it would take their rows along (a milestone just moved to another goal) or have them refused. The store asks the same question, so a change made with a connection goes behind one that is still waiting. Settings are one row but merged key by key: one that waits for the person holds up no other.
   - **Folding** (`coalesce`): a change is folded into the last one for the same row only while it is certain that this one never left the device (`tried: false`, written down before anything is sent). A repeat of a change that may have arrived counts as done as soon as the row is found, so whatever was folded into it would be lost. Nor past a change it has to go behind: new task, new goal, then a link from the one to the other stay three requests.
   - **A stand-in that turns out to have another id** (the habit was ticked on another device too): everything that waits is moved to the row that is really there.
6. **Automatic sync** – on `online`, on tab focus, on a timer for the earliest retry, every 60 s while something is waiting, at startup, and via Background Sync where supported (it wakes open windows; see Limits).
7. **Conflict detection and safe resolution** – optimistic concurrency on `updated_at`, no database change needed:
   - the engine reads the server row, then writes with `ifUpdatedAt` (`UPDATE … WHERE updated_at = <seen>`); a write that loses the race cannot overwrite;
   - **different fields changed** on both sides → both edits are kept automatically;
   - **same field, different values** → the change stops, the server value stays, the person picks per field (this device / other device) in the Sync Center. The other fields of the same edit are sent with the answer, whichever it is. Columns that belong together (`FIELD_SETS`: a start and an end time) are asked about together, and the times the app notes along with a status (`FOLLOWS`) are never asked about. A link (`…_id`) that is empty there is no question either: the database empties it itself when the row it points to is deleted, and the new one stands;
   - edited here, deleted elsewhere → restore my version, or let it stay deleted;
   - deleted here, edited elsewhere → keep it, or delete anyway;
   - the next occurrence of a repeating task is made from the task as the server has it by then (`copyOf`), and one that another device made first stands;
   - keyed upserts (journal day, habit log, settings) resolve to insert-or-edit with the same rules; a row another device created for the same key while offline is a conflict, not an overwrite.
   - An edit form sends only the fields that differ from the row it was filled from (`saveEdit` in `packages/data/src/api.js`, the rule and the columns that go together in `packages/core/src/formChanges.js`), so a value another device saved while the form was open is not put back, online or from the queue. The form hooks keep that row: `useDialogForm({ record })` on the web, `reset(values, row)` of `useZodForm` on the phone; a refetch never replaces it. A new edit form must use them.
   - Settings kept as JSON (`MERGE_COLUMNS`: notifications, `habit_prefs`, calendar, workout plan, focus, saved reports, look) are compared key by key, and lists of things with ids (quick-log reminders, saved reports) item by item: changes to different settings are both kept, the same setting changed on two devices is a conflict. A settings change made while earlier ones are still waiting goes behind them. Online saves follow the same rule: `saveSettings` (`hooks/settingsSave.js`, on the phone `hooks/useSettings.ts`) reads the account's row first and lays only what the person changed over it.
   - Choosing "mine" re-sends against the server row as it is *now*, so even that cannot overwrite something newer.
8. **Sync status** – header pill (offline with count, waiting, syncing, needs attention, sign in), offline banner, Sync Center with last-synced time and per-change status; the existing "All changes saved" indicator is untouched.
9. **No duplicate submissions** – every insert carries its final id, and unless it certainly never left the device the engine looks for the row before sending it; a repeat that finds the row counts as done; a single flush per tab (single-flight) and per browser (Web Locks); realtime echoes of rows with waiting changes are ignored; the outbox entry is removed only after the server confirms.
10. **Retry and backoff** – no connection: waits for `online`, not counted as an attempt, spacing 2 s up to 30 s; server hiccup (5xx, 429, timeout, connection-class SQLSTATE): 2 s, 4 s, 8 s … capped at 5 min, ±20 % jitter, 8 attempts; expired session: pauses without losing anything, resumes after sign-in; anything the server will never accept (validation, permission): stops, keeps the change, shows the reason with Try again / Discard (Discard asks first, and takes the later changes to a refused new row along). Correcting a refused change sends it again.
    - **Locked app or module:** the server answers a locked session with nothing, and refuses its writes. Before "not there" is taken for "deleted elsewhere", or "no permission" for a refusal, the engine asks the server whether the table is locked (`isOpen`). If so the change waits and goes out after unlocking.
      Until then nothing of it shows on the web: `overlay` leaves out the tables of a locked module, and the Sync Center only names the module. (The phone asks for the PIN as a whole, so nothing is on the screen there.)
    - **No sign-in at hand:** after more than an hour offline supabase-js sends its first requests with the public key, which the database refuses. While somebody is signed in, `createSupabaseClient` does not let such a request to the database out; it counts as no connection yet.
11. **Protecting tokens and data**
    - No sign-in token is ever written by this feature (a test scans every store for token patterns). The session stays where Supabase keeps it; the service worker never sees it (that is why Background Sync only wakes the page).
    - Cached rows and queued changes are **AES-GCM encrypted** with a non-extractable key; each blob is bound to its own key name (swapping or tampering fails to decrypt).
    - If WebCrypto or IndexedDB is missing, the feature **switches itself off** (online-only as before); nothing is ever stored in the clear.
    - The cache is wiped on **sign-out, app lock, and any module-lock change** ("locked means gone" holds on disk too). Hydration, and the copy the Dashboard opens with, happen only after the lock gate, and the lock itself needs the server, so a locked app cannot be opened offline.
    - Unsent changes survive sign-out (so nothing is lost), stay encrypted, are tied to the user id, and never go out under another account.
    - **Erase all data** and **deleting the account** remove the copies and the waiting changes of this browser too (`wipeAll`): a change sent later would bring back what was just deleted. Another device that still has unsent changes sends them when it is back: open it once before you erase.
    - Service worker never caches the database/auth API.
12. **Loading / offline / error / recovery states** – existing skeletons unchanged; offline banner wording; Sync pill and Sync Center states; a table with no saved copy offline shows the existing error state with Try again; failures show the server's reason.
13. **Performance** – snapshot writes are debounced (500 ms) and per table; the outbox writes only the changed entry; an empty sync round is never announced; the offline layer is a no-op when nothing is queued; no extra requests while online except a conflict check per queued edit.
14. **Opening the Dashboard from the copy** (Dec 2026) – below.
15. **Testing** – below.

## The Dashboard opens from the copy

Until December 2026 the copy was used only with no connection, so every online opening waited for every table. The Dashboard now shows the copy first and replaces it when the server answers.

- **Opt-in, per page.** A table's copy is shown only inside `<CopyFirst.Provider value>` (`hooks/store.js`), and only `OverviewPage` has it. Anywhere else `useTable` reports the table as loading until the server has answered, because pages and background jobs act on what they read: an edit form saves every field it was filled with, reminders fire, challenges close, a link opens the record it names. Check all of that before giving it to another page.
- **`unconfirmed`** lists the tables whose copy is on screen. `isReady`, `isFresh` and `await load()` all wait for the server, whatever is on screen.
- **Locks.** `SecurityProvider` calls `allowCopies` with the server's first answer about the app lock, and `setClosedTables` for locked modules. Until then, and after a lock or sign-out, no copy is shown. Tables of a locked module are not saved either: the server returns no rows for them, and that must not replace the copy.
- **When the server cannot be reached** the copy stays, marked as a copy (`cachedAt`). **When it refuses**, the rows are taken off the screen.
- **A change made while the copy is on screen** is kept: the answer is fetched again after it (`versions`).
- A day the server says was already finished elsewhere sets off no confetti (`DayCleared`).

## Testing

Automated (all run with `VITE_SUPABASE_URL=` blanked so nothing touches the real project):

- `packages/core/tests/offlineSync.test.js` – error classes, backoff curve and jitter, queue merging, conflict planning for edits and deletes, per-field resolution.
- `packages/data/tests/offlineQueue.test.js` and `offlineEngine.test.js` – the queue and the engine over a disk and a server that can fail in every way that matters (`src/testing/offlineDevice.js`): lost answers, restarts, two tabs, locks, another account, conflicts, repeating tasks.
- `packages/data/tests/offlineRandom.test.js` – hundreds of random days: taps, lost answers, restarts, locks, and a second device. With one device the account must end exactly as the screen showed it; with two, nothing may be lost unasked, doubled or refused. Rows that point to each other (goals, milestones, events; the test server has foreign keys then) must end up as if the connection had always been there.
- `packages/data` adapter contract (`get`/`find`, guarded update, guarded remove, an insert that waited on the device) – runs against the Supabase adapter over the fake client and, in `apps/web`, against the dev adapter.
- `apps/web/tests/offlineSync.test.js` – the web's store, queue and engine together, against a shared in-memory "server" with a second device writing to it:
  - vault round trip, tamper/rebind refusal, non-extractable key, no tokens anywhere in IndexedDB;
  - create/edit/delete offline then sync; burst coalescing; create-then-delete cancels; refresh keeps waiting changes; real rejections still roll back immediately; database functions refuse offline honestly; online-only fallback without IndexedDB;
  - restart: queue read back after "closing the tab"; offline open from the encrypted copy; cache wipe; another account never sees or sends the queue;
  - duplicate prevention (reply lost, three simultaneous flushes);
  - retry: growing backoff, permanent failure kept and retried/discarded, expired session pause/resume, connection drop mid-queue keeps order;
  - multi-device conflicts: different field merges, same field asks, keep theirs, keep mine, per-field, edited-vs-deleted both ways, both-deleted, blocked row does not block others, realtime does not overwrite waiting rows; keyed upserts incl. same-day journal entry created elsewhere;
  - what the queue used to get wrong until December 2026, one test each;
  - status transitions.
- `apps/web/e2e/offline.spec.js` – in a real browser whose connection is cut: added and ticked offline, closed before the connection is back, the same field changed on two devices, two tabs.
- `apps/web/tests/syncUi.test.jsx` – 3 tests: pill and banner states through offline → synced, Sync Center listing, and the conflict chooser end to end.

Real browser (Chromium in the app's browser pane, production build with the local backend, `vite preview`):

- Service worker active, precache present, `sw-sync.js` imported.
- Device key is `AES-GCM`, `extractable: false`; 22 table snapshots written.
- Offline add of a task through the real form: stayed on screen, 1 encrypted outbox entry, pill "Offline · 1 saved", Sync Center listed "New task · Waiting to sync"; back online it sent once, the queue emptied, the pill disappeared, one row in the database.
- With the preview server **stopped**, loading `/habits` fully rendered from the service worker.
- This also caught a real bug (the engine kept retrying while the browser said offline); fixed and re-verified.

Full-suite results: see the final message for the numbers and the failures that are not from this change.

## Limits (be aware)

- **Database functions (RPCs)** – `add_water`, `log_water`, `add_savings`, `replace_exercise_logs` – compute on the server and are not safe to replay, so they report "can't reach the server" offline instead of queuing. Quick water logging and savings deposits need a connection; their rows are visible offline. When the answer to a drink or a deposit gets lost and the person adds it again, it is looked for first and counts once (`addOnce` in `packages/data/src/api.js`).
- **Background Sync only wakes an open window.** The service worker cannot send because it deliberately never gets the session. With no window open, the queue is sent at the next visit.
- **Write-ahead is on failure, not before every request.** A change is queued when the request fails or the browser reports offline. A tab closed in the middle of a live request still triggers the existing "unsaved changes" prompt.
- **With an app lock the web app cannot be opened, or loaded again, without a connection.** Without one it opens if the server's last word for this account in this browser was
  "no app lock" (`features/security/lastAnswer.js`, the phone's [rule](#opening-without-a-connection)); the server is asked again until it answers. The sign-in is read with
  `services/storedSession.js`, because the library says "nobody" when one that has run out cannot be renewed. A lock switched on elsewhere is noticed only with a connection.
- **A server error while saving with a connection is not queued:** the person is told, and nothing is saved. Only a missing connection is.
- Notifications are never queued (the app raises them itself; a replay would announce twice).
- A person who signs out with unsent changes keeps them (encrypted) for their next sign-in on this device; a shared-computer user should sync before signing out. The sign-out dialog does not yet warn about this.
- Safari/iOS has no Background Sync; everything else works the same.
- Row-level "pending" badges are not on every list yet; the global pill and the Sync Center show them.

## The phone app

Everyday changes made without a connection are kept on the phone and sent when the server answers again. The queue and the engine are the web's
(`packages/data`), so what is said above about order, folding, conflicts, retries, refusals and locks holds here too.

### What waits, and what needs a connection

| Waits on the phone | Needs a connection |
| --- | --- |
| Tasks: add, edit, tick, move, delete. Habits: tick, skip, untick. Transactions, notes, journal, food log, the day log and check-in, sleep entries, body measurements: add, edit, delete | Everything else: water, savings deposits, workouts, calendar events, habits and goals themselves, bills, timers, reminders, budgets, settings |

`WAITS` in `apps/mobile/src/data/sync.ts` is the list. Water, savings and workouts are saved by database functions that take no id, so an answer that got lost
would count twice if they were sent again by themselves. The others are worked out from what the server has at that moment (a series of events, the next bill), or were left out of the first version.
To add a table: it is written with `store.insert` / `update` / `upsert` / `remove`, no step that needs the server comes after it, and its unique keys are in
`CONFLICT_KEYS` (`packages/constants/src/schema.js`).

### How a change is saved

| File (`apps/mobile/src/`) | Role |
| --- | --- |
| `data/sync.ts` | What the phone adds to the shared queue: which tables wait, who may see the changes and when, what a save does when no answer comes, when to try again. Pure |
| `data/connection.ts` | Whether the server can be reached, learned from the requests themselves. A request that gets no answer for a minute is cut off (`NO_ANSWER_MS`): Android has no more than five at a time on their way to one server, and five silent ones would hold up everything else until the app is started again |
| `data/ask.ts` | How long a request or a page's download is waited for before it counts as no connection |
| `data/downloads.ts` | A table that was asked for before a change was confirmed, and arrives after it, does not take that change off the screen |
| `data/waiting.ts`, `waitingDevice.ts` | The queue's disk: one encrypted file per change; the second file holds the real files, key store and cipher |
| `data/syncDevice.ts` | Puts the real parts together |
| `data/queryStore.ts` | The store: sends or keeps a change, and lays the waiting ones over the rows |
| `features/sync/` | The list of waiting changes, its words, and the questions before leaving |

1. **A save goes to the server first.** It is kept on the phone when there is no answer within 10 seconds, or at once when the last request got none either, or
   when an earlier change it depends on is still waiting. What the server refuses is not kept: the form stays open and says why. A change that could not be
   written to the phone's storage is an error too, so "saved" is never said too early.
2. **It shows at once, everywhere.** Lists, totals and streaks count with it: `peek`, `useTable` and `useTables` lay the waiting changes over the server's rows. The
   query cache itself only ever holds what the server confirmed.
3. **It keeps the date and time at which it was made**, and only the fields that were changed are sent (`saveEdit`).
4. **When it is sent:** when any request gets an answer again, when the app comes back to the screen, on "Try now", and while something waits on a timer (1 s, then
   less and less often, up to every 30 s). Only while the app is open: closed or in the background it sends nothing.
5. **Never twice:** new rows get their id on the phone, and one that may have arrived is looked for before it is sent again.

### What the person sees

- **One line at the bottom:** "Can't reach the server. 3 changes are waiting to be saved. Tap to see them." A tap opens "Changes on this phone", with every change in
  plain words, "Try again" and "Discard" for one the server refused, and the choice between "This phone" and "Other device" for one that was also changed elsewhere.
- **Signing out** with unsaved changes asks first, on every screen that offers it. They stay on the phone, encrypted, and are saved at the next sign-in to the same
  account on this phone. A sign-out that nobody asked for (the session was ended on another device) cannot ask; the changes stay as well.
- **Deleting the account** says that they are deleted too, and removes them with their key.

### Whose changes, and where they are

- **One account, one key.** A change is a file in the app's private documents folder, in a folder of its account, sealed with AES-256-GCM. The key is that account's
  own, in the Keychain / Keystore, and never leaves the phone: the files in a phone backup cannot be opened elsewhere. Each file is bound to its account and its
  own name. Another person who signs in on the same phone never sees or sends them.
- **Locked means closed here too.** Nothing is read, shown or sent before the server has said that the app is unlocked, or while it is locked. Opened
  [without a connection](#opening-without-a-connection), the app reads and shows them, and sends nothing before the server has answered.
- **Not in the cache folder**, where the saved copy is: the system may empty that. Unlike the copy, a file that cannot be read is left where it is, and a key store
  that does not answer never leads to a new key.

### The saved copy

The phone also keeps the last rows of the tables Home reads, so that opening the app shows Home at once and refreshes it in the background
(`apps/mobile/src/data/savedCopy.ts`, device parts in `savedCopyDevice.ts`).

- **Home only.** An edit form is filled once, when it opens. Filled from a saved copy it would show old values as if they were today's. So every screen waits for the
  server unless it opts out with `<FreshOnly.Provider value={false}>`. Only Home does, because nothing on it opens a form on a stored row, and with it the quick
  forms for a new task, expense or application and the list of habits to tick: they need the person's day, currency and habits, and no stored row either. Without
  a connection the other pages show what was loaded since the app was opened. A page that has nothing yet says after 3 seconds that the server cannot be
  reached, and fills itself when it can.
- **Beside the cache, never in it.** `useTable` / `useTables` lay the copy under the screen and say `unconfirmed` until the server has answered.
  `store.peek`, `store.load` and the query cache itself only ever hold server rows, so the widget and every runner are unaffected by it.
- **Nothing acts on it.** The jobs in `app/(app)/_layout.tsx` are mounted inside `<FreshOnly.Provider value>` (also the default), where a copy counts as "still loading", and
  `useSettings().row` stays null until the server has confirmed it. A new background job belongs in there too.
- **No connection:** Home keeps the copy, with one line at the bottom saying how old it is (the oldest table on it; the time follows the server's last answer, at
  most an hour behind). A refusal by the server removes it. When the connection goes while the app is open, every screen keeps what it had loaded and the same line
  says since when (`src/data/lostConnection.ts`); only a screen with nothing loaded shows the error. While changes wait the line is about them, and the age of the
  data is in the list it opens.
- **Storage:** one AES-256-GCM file per table in the app's private cache folder (not in phone backups). The key and whose it is are in the Keychain / Keystore.
- **Privacy:** nothing is decrypted until the server has said the app is unlocked, or, without a connection, unless it said the last time that there is no app
  lock (below). Locking empties the memory; the encrypted files stay, so the next unlock is fast too. Tables of modules with a lock of their own are never saved. Signing out, deleting the account or another person signing in removes files and key.

### Opening without a connection

When the server does not answer, the app opens only if **its last word for this account on this phone was "no app lock"**. Home then shows the saved copy, and what can
be ticked or added there waits like any other change. Everybody else gets "Can't check your security settings", as before.

| File (`apps/mobile/src/`) | Role |
| --- | --- |
| `features/security/lastAnswer.ts`, `lastAnswerDevice.ts` | The last word: one entry in the Keychain / Keystore, that this account has no app lock. There is no entry for anything else |
| `features/security/lockController.ts` | When the app opens without an answer (status `'unchecked'`), and when the server is asked again |
| `lib/storedSession.ts` | Who is signed in, read from the phone at once. An hour after the last renewal the sign-in library first tries to renew it, for 25 seconds without a connection, and then says that nobody is signed in |

- **It stays closed** when there was a lock (of the whole app or of single modules), when the server has never answered for this account on this phone, when somebody
  else used the phone last, after signing out or deleting the account, and when the entry cannot be read. An answer that is not about the lock (a refusal, a sign-in that is not accepted) never
  opens it either: only no answer at all does, or a server that is out of order (5xx).
- **How soon:** at once when there is no connection, and after 5 seconds when the answer is slow.
- **The server is asked again** when any request gets an answer, when the app comes back to the screen, on "Try now" or a tap on the line at the bottom, and by itself after
  5, 10, 20 and then every 30 seconds. Its answer counts at once: a lock closes the app and empties the memory, and a session that was ended elsewhere signs out.
- **No waiting change is sent before that answer.** If it is a lock, they go out after unlocking.
- **Nothing acts on what is missing.** The jobs that run by themselves (reminders, recurring transactions, banners, the number on the app icon) start when the server's rows
  are there. Answers to quick-log reminders that could not be saved are added when the connection is back.
- **Switching the lock on from this phone** removes the entry before the request is sent. If the answer to it gets lost, the app no longer opens without a connection.
- **What this gives up:** a lock switched on from another device, or this phone signed out from there, is not noticed while the phone has no connection
  ([APP_SECURITY.md](APP_SECURITY.md) §9.1).
- **Signing out without a connection** removes the sign-in from this phone at once. The server does not hear of it: the phone stays in "Where you're signed in" on the
  other devices, and can be signed out there.

### Limits

- With an app lock the app does not open without a connection: only the server knows whether it is unlocked.
- A page that was not opened with a connection since the app was started has nothing to edit. Adding from Home works.
- Nothing tells the app that the connection is back; it finds out with its next request, at most half a minute later while something waits. "Try now" asks at once.
- The home screen widget and the answer buttons of the quick-log reminders have their own ways of saving: a tap on the widget still needs a connection.
- A timer that runs out while the phone is asleep sends nothing: iOS and Android stop an app in the background. Opening it sends what waits.

### Testing on the phone's side

- `apps/mobile/tests/sync.test.ts` – the phone's store, queue and engine over a server that can be switched off, go silent, lose its answers or refuse: every table that
  waits, the order of saves, another device's changes, the app closed and opened again, another person, the lock, a full disk.
- `connection.test.ts`, `waiting.test.ts` (the files: a crash at every step, damage, a key that is gone), `syncWords.test.ts`, `queryStore.test.ts`, `savedCopy.test.ts`.
- `lockController.test.ts` (block "without a connection") and `lastAnswer.test.ts` – when the app opens without an answer, when it does not, and what the first answer does.
  `storedSession.test.ts` – who is signed in, with the real sign-in library: a sign-in that has run out, signing out and deleting the account while the connection goes.
- `apps/mobile/tests-rn/openOffline.test.tsx` – the whole app, from its root to Home, opened without a connection: with no lock, with a lock at the last answer, never
  answered, another account before (which sees nothing of the first one's copy), signed out or the account deleted in between, and a lock that is found when the
  connection is back.
- `apps/mobile/tests-rn/waitingChanges.test.tsx` – the line, the list, the choices and the questions before leaving, drawn for real; `lockScreen` and `securityScreen` for the
  other places that sign out.

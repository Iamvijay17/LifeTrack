# Web ↔ Mobile feature parity

Both apps share the same Supabase backend, data models (`@lifetrack/schemas`), business logic (`@lifetrack/core`) and
data operations (`@lifetrack/data`). Numbers are guaranteed identical by a golden dataset
(`packages/core/tests/parity.test.js`, `apps/mobile/tests/parity.test.ts`). This file records what each platform does,
and every **deliberate** difference. Anything not listed as a difference is expected to behave the same.

| Web route | Mobile screen | Status | Deliberate differences |
|---|---|---|---|
| `/` Dashboard | Dashboard tab | ✅ | Quick actions open the same forms in sheets; no global FAB. A row in Today or Upcoming opens the record itself; on the web most rows open its page or day. Completing a task offers Undo on both, except for a repeating task. The Today list is the same on both, calendar events included; on mobile a ticked task can be un-ticked in the list. |
| `/planner` | Planner tab | ✅ | Sectioned list; actions via a sheet instead of a hover menu. Tap the day to go to any date. "Move to tomorrow" and "Move to next week" are web-only for now. |
| `/calendar` | More → Calendar | ✅ | Month with a list of the chosen day; no week, hour-grid or agenda view, drag, search, filters, unscheduled tray or Calendar settings (the web's settings are respected). Challenge days are web-only. Creating, editing, repeat scopes and deleting use the same shared code ([CALENDAR.md](CALENDAR.md) §9). |
| `/habits` | Habits tab | ✅ | Heatmap shows 20 weeks (web 26) to fit a phone; scrolls horizontally. |
| `/focus` | More → Focus Timer | ✅ | Timer state is per device (as on web). The end of a timer also sends a local notification when the app is not open. |
| `/learning` | More → Career & Learning | ✅ | — |
| `/goals` | More → Goals & Milestones | ✅ | — |
| `/jobs` | More → Job Switch | ✅ | Pipeline list with status filter chips instead of a drag-and-drop board; interviews as an agenda list instead of a month calendar. |
| `/fitness` | More → Gym & Fitness | ✅ | Personal records, with the estimated 1RM, sit at the top of History; tapping one (or Exercise progress) opens the per-exercise chart: top weight, volume, top reps and the estimate over time, as in the web's Progress tab. The month calendar is web-only for now. Both have set types and supersets (tap a set's number; "Superset" on an exercise opens a list, a sheet on the phone) and the rest timer, which the ✓ on a set starts; on the phone its end is also a local notification when the app is not in front. |
| `/health` | More → Sleep & Health | ✅ | Same sleep goal, regularity and energy numbers (shared logic). The Health Connect import runs on Android only; imported values show everywhere. |
| `/finance` | Finance tab | ✅ | Filters are chips (no from/to date inputs); CSV download is web-only. Bills & subscriptions is a tab on both. |
| `/notes` | More → Notes & Journal | ✅ | A note opened from search, or from a link that names it, opens on both; a journal entry opens on its day on the phone. |
| `/analytics` | More → Analytics | ✅ | Charts have accessibility summaries instead of hover tooltips. |
| `/settings` | More → Settings | ✅ | Includes in-app account deletion (App Store requirement). The date and time format is chosen on the web; the phone and its home screen widget follow it. |
| `/reports` | — | ⏸ not built | Planned as a light add-on (folded into Analytics). |
| `/export` (JSON backup/restore, CSV) | — | ⏸ not built | Desktop-oriented; planned as a later add-on. |
| `/notifications` (inbox, reminders, preferences) | More → Notifications & Reminders | ✅ | Inbox, snooze, dismiss, History with search, priorities, quiet hours, smart-notification times and categories on both ([NOTIFICATIONS.md](NOTIFICATIONS.md) §10). Both say when a snooze ends; the phone also with the app closed. The phone adds a per-device **push** toggle (see `docs/NATIVE.md`). Web only: the drawer, priority and status filters, sorting, swipe, and making the nudges from other modules (they show on both). |
| Global search (Ctrl+K, `/search`) | More → Search, and the Dashboard's search button | ✅ | Same database search. The phone shows the best 50 matches by type, without filters, sorting or paging. A result opens the record itself on every kind that has a sheet ([SEARCH.md](SEARCH.md)); on the web that is notes and job applications, the rest open their page. |
| Offline copy and sync | Saved copy, "Changes on this phone" | ✅ for everyday changes | On both, the Dashboard opens with last time's data at once; other screens wait for the server. Both keep changes made without a connection and send them later, with the same rules. On the web that is nearly every change; on the phone tasks, habit ticks, transactions, notes, journal, food, the day log, sleep and body measurements. Without a connection the web opens every page it has shown before; the phone shows Home and what was loaded since it was opened ([OFFLINE_SYNC.md](OFFLINE_SYNC.md#the-phone-app)). |
| `/login` `/register` `/forgot-password` `/reset-password` | Sign-in, Sign-up, Forgot, Reset | ✅ | Mobile uses PKCE deep links (`lifetrack://…`). The new-password strength rules are web-only for now. |
| `/security` (app lock, fingerprint / face unlock, change password, sessions) | More → Security & Privacy (App lock, Fingerprint & face unlock, Where you're signed in) | ✅ except change password | The phone has the same app lock: a lock screen **instead of** the app, PIN keypad, auto-lock (leaving the app, idle, coming back), heartbeat, *Lock now*, *Forgot PIN*, the session list, and it unlocks **its own session**, so a phone no longer needs to be marked *trusted*. Fingerprint / face unlock uses the platform's primitives (Android BiometricPrompt + Keystore, iOS LocalAuthentication + Keychain) through the `device-key` Edge Function, **not** WebAuthn passkeys: a web passkey does not unlock a phone and a phone's key does not unlock a browser. Differences: **change password** (current password checked, strength meter, other devices signed out) is web-only; there is no *Trust* button on the phone (it is not needed; an existing *trusted* mark can be withdrawn); the biometric key is released into the app's memory to sign ([APP_SECURITY.md](APP_SECURITY.md) §9.2). Built and tested without a device; not yet run on one (§9.3). |

## Not verified without a device
Layout, keyboard behaviour in sheets, native date/time pickers, SecureStore session persistence and deep links were checked on an Android 12 emulator on
24 December 2026 ([NATIVE.md](NATIVE.md) lists what was tried), not on a real phone or on iOS. Realtime sync has only been verified by typecheck, tests and bundling.

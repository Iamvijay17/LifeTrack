# Notification & Reminder Center

The web app's notification centre: one inbox for reminders, calendar alerts and the nudges that come from your other modules, with priorities, snooze,
dismiss, reschedule, search, quiet hours, browser notifications and a history. It extends the reminders and notifications that already existed (the same
two tables, the same Edge Function, the same unique `dedupe_key`) and does not replace them. The phone app has the inbox, snooze, history and settings too (§10). No paid service and
no AI is involved.

Everything below is for web (`/notifications` and the bell in the header) unless it says otherwise.

## 1. What was there before, and what this adds

| Before | Now |
|---|---|
| Inbox with unread, mark read, delete | Inbox of what needs attention; **dismiss** (kept in History), **snooze**, **reschedule**, mark read **and unread**, undo |
| Reminders: kind, date, time, repeat none / daily / weekly / monthly | Adds **priority**, a **note**, **weekdays** and **yearly** repeats, **reschedule**, an **Overdue** flag |
| Per-kind on/off switches | The same switches, now **categories**; plus **quiet hours**, **desktop notifications** and the times of the daily nudges |
| Calendar alerts raised notifications (and had their own toast and browser pop-up) | Unchanged in what they create; **announcing** them is now done in one place, so quiet hours and priority apply |
| Only reminders and calendar alerts produced notifications | **Smart notifications** from tasks, habits, fitness, finance, jobs, learning and goals |
| Bell dropdown | **Animated drawer** with the same cards, filters and actions as the page |
| No search, no filters | Search; category, priority and status filters; sort by newest or most important |
| Nothing for a reminder that fired late | Notifications record when they were **due**; a late one is shown as **Missed · was due …** |
| Deleting was the only way to clear | **History** keeps everything; deleting is a separate, confirmed step |

## 2. The model

A notification is in one of four states, derived from three columns (`read_at`, `snoozed_until`, `dismissed_at`):

| State | Meaning | Where it shows |
|---|---|---|
| **Inbox** | not dismissed, not snoozed into the future | Inbox tab, drawer, bell count (if unread) |
| **Snoozed** | hidden until `snoozed_until`; then it is in the inbox again and **unread**, and announces itself again | "Snoozed (n)" under the inbox; History |
| **Dismissed** | out of the inbox; marked read | History |
| **Deleted** | gone for good (only from History, after a confirmation) | nowhere |

* **Unread** only counts what you can see: a snoozed or dismissed notification is never in the badge.
* **Snooze and reschedule are one thing.** "1 hour", "This evening", "Tomorrow morning", "Next week" and "Pick date & time…" all set `snoozed_until`. For a
  notification that came from a repeating reminder this moves *that occurrence*; to change the series, edit the reminder. Moving a reminder's own date and
  time is **Reschedule…** in the Reminders tab, which also arms it again.
* Snoozing makes the notification unread again, on purpose, so it is noticed when it comes back.
* A **category** is the notification's `kind`: Reminders (`custom`), Tasks, Calendar (`event`), Habits, Fitness (`workout`), Finance (`bill`), Learning
  (`study`), Jobs (`job`), Goals (`goal`), System. A reminder's *type* is its category, so one switch governs the reminders and the nudges of that module.
* **Priority**: `low`, `normal`, `high`, `urgent`. High and urgent get a coloured bar and badge, a firmer toast and stay longer; urgent also breaks through
  quiet hours (unless you turn that off). Tasks and events say `medium` where notifications say `normal`; the two are mapped.

All of the rules live in `packages/core/src/notifications.js` and `notificationSources.js` (pure, both shared with the Edge Function). The web hooks and
components only wire them up.

## 3. Where notifications come from

| Source | Created by | Key (`dedupe_key`) | When |
|---|---|---|---|
| Your reminders | `fireDueReminders` (open app) and the `send-reminders` Edge Function | `reminder:<id>:<day>` | at the reminder's time; late ones when something next runs |
| Calendar alerts | the `send-reminders` Edge Function, or `useCalendarAlerts` (open app) two minutes later | `cal:<kind>:<id>:<occurrence>:<minutes>@<start>` | the chosen time before an event or timed task |
| Tasks | smart (see below) | `src:tasks-today:<day>`, `src:tasks-overdue:<day>` | the morning time: "3 tasks due today", "2 overdue tasks" |
| Habits | smart | `src:habits:<day>` | the evening time, only if some are left |
| Fitness | smart | `src:workout:<day>` | the morning time, if today has a workout planned and not done |
| Finance | smart | `src:bills-today:<day>`, `src:bills-tomorrow:<day>`, `src:bills-soon:<due day>`, `src:budget:<month>:<level>`, `src:budget:<month>:<category>:<level>` | bills: today in the morning, tomorrow in the evening, monthly and yearly ones also three days ahead in the morning; silent while Finance is locked; budget: when 80 % or 100 % is passed, at once in an open app, at the next morning or evening time from the server |
| Jobs | smart | `src:interview:<id>:<lead>`, `src:followups:<day>` | an interview heads-up (15 min to 1 day before); follow-ups in the morning |
| Learning | smart | `src:revision:<day>` | the morning time: topics to revise today |
| Goals | smart | `src:goals:<day>` | the morning time: goals and milestones due today or tomorrow |
| Health | smart | `src:health:<what>:<day>` | the reminders and the weekly recap you switched on, each at its own time (all off by default) |
| Nothing logged today | smart | `src:log:<day>` | the evening time, for what you usually log and have not logged yet |

Smart notifications are **summaries** (one per category per day), never one per item. They are computed from the same rows the screens use, by asking
`todayAgenda` rather than re-deciding what is "today" (`packages/core/src/agenda.js`), so the inbox and the Today list cannot disagree. For someone with a
phone registered for push the `send-reminders` Edge Function makes them, so they arrive with every app closed (§7). An open website makes them too, two
minutes later (an open phone app only the Health ones), and is the only one to do so for someone without a phone.

## 4. Reliability

* **No duplicates.** Every notification carries a key naming what it is about and which day. The key is unique per user **in the database**
  (`notifications_dedupe_uq`), so with the app open on a phone, a laptop and two tabs, and the server job running, all of them try, one insert wins and the
  others are told so (`23505`) and carry on. A device also remembers the keys it has raised (`localStorage`), so deleting a notification does not bring it back on the next
  refresh, and checks the loaded rows first to avoid pointless inserts.
* **Announcing is per device and once.** `useNotificationDelivery` looks at the *rows*, not at who made them, so reminders, calendar alerts, smart
  notifications and rows made by another device or by the server are all announced the same way. A device announces an arrival once, remembers it across
  a refresh, and does not replay old ones: opening the app long after something arrived just shows it in the inbox. A snoozed notification that wakes is a
  new arrival.
* **Survives refreshes.** Everything that matters is in the database (read, snooze, dismiss, settings). Only "what this device has already announced" is in
  `localStorage`, and losing it costs at most one repeated pop-up.
* **A table that has not loaded is never treated as empty.** Smart notifications skip any category whose data is not all there, so "3 habits left today" cannot
  appear while the habit log is still loading.
* **Missed and overdue reminders.** A reminder whose time passed while every device was off fires when the next one starts, once, even for a repeating
  reminder that was missed for days (it then moves to its next date after today). Its notification records `due_at`, the time it was meant for, and is shown
  as **Missed · was due Mon, 9:00 AM** when it arrives more than 15 minutes late. In the Reminders tab an active reminder whose time has passed is flagged
  **Overdue**.
* **Timezone.** A reminder is a wall-clock time, read in the timezone in Settings (so it moves with the zone, as it always did); `due_at` is the real instant.
  Quiet hours, the morning and evening times, "This evening" and "Tomorrow morning", the day groups and "today" all use that zone, including across
  daylight-saving changes (`zonedToMs` in `@lifetrack/utils`). The server job reads each user's own zone.

## 5. Quiet hours and desktop notifications

* **Quiet hours** (default off, 22:00 to 07:00 when turned on, overnight windows supported) hold the *interruption*, not the notification: it is in the inbox
  at once. When the window ends, what was held is **summed up in one message** ("3 notifications while you were away"). Urgent notifications still come
  through unless you switch that off. The server job applies the same rule to **phone pushes**: during quiet hours only something urgent is pushed, the
  rest wait in the inbox. An event or task with the priority urgent counts as urgent, and so does a summary with an urgent task in it.
* **Desktop notifications** are the browser's own pop-ups and need its permission, which is asked **only when you turn the switch on**. They are shown when
  your attention is elsewhere (the page is in the background, or the window is not focused); a page you can see gets a toast instead. Each is tagged with
  the notification's id so two tabs never stack duplicates. "Send a test notification" shows what one looks like. If the browser blocks them the page says
  so and how to allow them. Calendar's older "browser notifications" switch keeps working for calendar alerts.
* They work while LifeTrack is open in some tab. A closed browser would need **Web Push** (a service worker, VAPID keys and a sender), which is not part of
  this build; see [ROADMAP.md](ROADMAP.md).

## 6. Preferences

*Desktop notifications* · *Quiet hours* (from, until, allow urgent) · *Smart notifications* (on/off, morning summary time, evening check-in time, interview
heads-up) · *Categories* (one switch each). Times are validated as you type: quiet hours cannot start and end together and the evening nudge has to be later
than the morning one; an invalid value is explained and not saved. Settings are saved to `user_settings.notification_settings` and the existing
`notification_prefs`, so they follow you to every device. *Quick-log reminders* (notifications with answer buttons that log in the background, edited here and on the
phone) are described in [QUICK_LOG.md](QUICK_LOG.md).

## 7. Technical map

| Piece | File |
|---|---|
| Rules: priorities, categories, settings, quiet hours, snooze, filters, search, grouping, delivery plan | `packages/core/src/notifications.js` (copied to `supabase/functions/_shared/` by `scripts/sync-function-core.mjs`) |
| Which calendar alerts are due, and what they say (web and server) | `packages/core/src/calendarAlerts.js` (copied to `supabase/functions/_shared/auto/`) |
| Sources for the other modules | `packages/core/src/notificationSources.js` (copied to `supabase/functions/_shared/auto/`) |
| Smart notifications on the server: whom to look at, what to read, what a lock hides | `supabase/functions/send-reminders/smart.js` |
| Reminder rules (repeats, due time, the notification a reminder becomes) | `packages/core/src/reminders.js` |
| Actions: `snoozeNotification`, `dismissNotification(s)`, `restoreNotification`, `markNotificationUnread`, `deleteNotifications`, `raiseNotification`, `rescheduleReminder` | `packages/data/src/api.js` |
| Migration | `supabase/migrations/0013_notification_center.sql` |
| Announce | `apps/web/src/features/notifications/useNotificationDelivery.js` |
| Create from modules | `apps/web/src/features/notifications/useSmartNotifications.js` |
| Reminders (open-app fallback) | `apps/web/src/features/notifications/useReminderRunner.js` |
| UI | `NotificationsPage`, `InboxTab`, `HistoryTab`, `RemindersTab`, `PreferencesTab`, `NotificationCard`, `NotificationList`, `FilterBar`, `NotificationDrawer`, `SnoozeMenu`, `SnoozeDialog` and `components/layout/NotificationBell.jsx` |

**Schema (0013, additive).** `reminders.priority`, `reminders.body`, `repeat` widened to `weekdays`/`yearly`; `notifications.priority`, `due_at`,
`snoozed_until`, `dismissed_at`, `kind` widened to `job`/`goal`; `user_settings.notification_settings` (object); two partial indexes. No new table, so RLS,
the owner trigger and the realtime publication already cover everything. Old app versions keep working: every new column has a default.

**Edge Function (`send-reminders`).** Copies the reminder's priority, note and `due_at` into the notification it creates, and skips the push (not the inbox
row) during quiet hours unless the reminder is urgent. It reads `notification_settings` with the user's other settings. It creates rows for **reminders**,
**calendar alerts**, the "not logged today" nudge and the other **smart notifications**.

**Calendar alerts on the server.** Every minute the function reads the open tasks and events that have an alert, and the changed or cancelled occurrences, two
days back to thirty ahead, and asks the shared rules (`packages/core/src/calendarAlerts.js`) what is due in each person's timezone.
* *Once.* The notification row is the claim: only the run or app whose insert succeeds announces or pushes. `calendar_alert_claims` (0041) remembers it for two
  days, written by a trigger on `notifications`, so deleting the notification does not let the next run raise it again. A repeat fails with `23505`, like a
  duplicate key. For half an hour the trigger also treats the key of web pages opened before this release (without `@<start>`) as the same alert.
* *Late.* An alert is raised at most 15 minutes after its time, then never. A save that failed is tried again by the next run within that time. A push that
  failed is **not** sent again, because it may have arrived; the alert is in the inbox.
* *Changes.* Rows are read fresh each run: a moved item alerts at its new time (also if the old alert already went out), a deleted, finished or cancelled one does not.
* *Preferences.* The Calendar category (`event`) switches off alerts for events and tasks alike. Quiet hours hold the push, not the inbox row.
* *Locks.* Tasks and events belong to no lockable module, so the app lock and module locks do not hold their alerts back, as with reminders. The alert shows
  the item's own title, and their part of the job reads no table that a lock closes.

**Smart notifications on the server.** The function asks the apps' own rules (`notificationSources.js`) and uses the apps' own keys, so a phone gets them with
LifeTrack closed. All kinds are included.
* *Who and when.* People with a phone registered for push, and the categories they have on. A category's rows are read in the one run in which its time comes
  (morning, evening, or a health reminder's own time), not every minute. Interviews about to start are the only thing looked for every minute. A budget has no
  time of its own and is looked at with the bills, morning and evening.
* *Once.* The notification row is the claim: whoever saves its key first tells the person. One that was read, dismissed or settled in an app keeps its key and
  cannot come back. Each run writes down how far it got (`smartAt` in its report in `job_runs`, 0027) and the next one starts from there, so one that was
  deleted is not made again a minute later. An open app waits two minutes, because only the server can push.
* *Late.* After an outage, up to 15 minutes. What is older is left to the apps, which make today's summaries when they are opened.
* *Pushes.* Up to three for one person in a run are pushed one by one, more as one message ("5 new notifications") that opens the inbox. The inbox has each of
  them. A push that failed is not sent again, because it may have arrived.
* *Module locks.* A module that is locked by name says nothing and is not read. Only Health still says bedtime and winding down, which go by the clock.
* *The whole-app lock.* Everything is told, but a push about Finance, Jobs, Fitness or Health shows no name, amount or figure ("Finance reminder: Open LifeTrack
  to see it"). Finance, which a locked session cannot read, is not spelled out in the inbox either ("A bill is due today"), and a category's budget is left to
  the app. Tasks, habits, goals and learning cannot be locked and keep their words, like reminders and calendar alerts.
* *Failures.* A table that cannot be read silences its own category only, until the next run. If the locks cannot be read, nobody is told anything until then.
* *Cost.* A quiet minute makes one query more than before. The run at someone's morning time makes up to 15 more, at an evening time up to 9, with every
  category on. They are made for all people due at that moment together (per 200 of them), and each notification is one insert.

**Motion.** `motion/react` with the app's tokens: the drawer slides in with a spring (from the right on a computer, up from the bottom on a phone, drag the
handle to close), cards rise in, leave to the right and the list closes the gap, the unread dot pulses, the bell rings when a new one arrives. A card can be
swiped right to dismiss on a phone. All of it respects the reduced-motion setting.

**Why the drawer is not modal.** A modal dialog makes the rest of the page inert, which would also make a toast's **Undo** and **View** buttons impossible to
press while the drawer is open. It still closes on Escape or a click outside, returns focus to the bell and ignores presses on a toast.

## 8. Limits (deliberate or known)

* Without a phone registered for push, smart notifications are made **only while LifeTrack is open** on a device. Closed everywhere, nothing is made until the
  next open, and then only today's summaries (and the one for any interview still ahead) are. With a phone the Edge Function makes them; that a push reaches a
  closed phone is still unproven live, see [KNOWN_ISSUES.md](KNOWN_ISSUES.md) U3.
* A summary says how things stood when it was made. An open app brings it up to date or marks it read once its work is done; the server does neither.
* An interview that is moved after its heads-up went out gets no second one.
* The server writes a date as "14 Nov", whatever date format was chosen under Appearance.
* Deleting a notification from History does not stop another device that has never seen it from making today's summary again, and a deleted budget warning is
  made again at the next morning or evening time while the budget is still over. Dismiss is the normal way.
* Desktop notifications need an open tab. No Web Push.
* The phone's alert at the end of a snooze is planned on that phone. A change made on another device reaches it the next time the app is open there (see §10).
* A reminder's time is a wall-clock time: changing the timezone in Settings moves it with the zone.
* Search is substring search over the title, text, category and priority; it is not ranked.

## 9. Tests

* `packages/core/tests/notifications.test.js`, `notificationSources.test.js`: every rule above, including quiet-hour windows across midnight and daylight saving,
  snooze choices from any weekday, delivery planning, and each source.
* `packages/core/tests/calendarAlerts.test.js`: when an event or task alert is due (time zones, all-day, repeats, exceptions, moves, lateness).
* `packages/core/tests/send-reminders.test.js`: the server pipeline with priority, `due_at` and quiet hours, and calendar alerts end to end.
* `packages/core/tests/send-reminders-smart.test.js`: the smart notifications from the server. Each kind reaches a closed app once and at its minute; an app open
  all day beside the server adds nothing; the server says what an open app would have said; locks, quiet hours, time zones, failures and what a run reads.
* `supabase/tests/pglite/smartReads.test.ts`: every read of that part on the real tables, a whole day of runs, and the claim against an open app.
* `supabase/functions/send-reminders/index.test.ts`: the function itself, with the requests it makes.
* `supabase/tests/pglite/calendarAlerts.test.ts`: one alert, once, in the real schema (0041).
* `packages/data/tests/notificationCenter.test.js`: the actions against the table schemas, including racing devices.
* `supabase/tests/pglite/notifications.test.ts`: the migration (constraints, defaults, indexes, isolation).
* `apps/web/tests/notifications.test.jsx`, `notificationHooks.test.jsx`, `notificationCenter.test.jsx`: components, the delivery and smart hooks, and the whole
  centre through the real app.
* `apps/web/e2e/notifications.spec.js`, `notifications-responsive.spec.js`: a real browser, including browser notifications (with a stand-in
  `Notification`), quiet hours, reload persistence, keyboard use, axe scans and phone layout with swipe.

## 10. On the phone

More → Notifications & Reminders (`apps/mobile/app/(app)/module/notifications.tsx`, parts in `apps/mobile/src/features/notifications`). The rules and the writes
are the shared ones above; the phone adds only the screens.

* **Inbox** (all, unread, snoozed), **History** (search, restore, delete for good), **Reminders** and **Settings**. Unread, in the tab and on the app icon, is
  `countUnread`: a snoozed one counts again once it is due.
* Snooze (the same choices, or a date and time), dismiss, mark read or unread, each shown at once and put back if saving fails. Dismiss and snooze offer Undo.
  A snoozed notification that is opened stays unread.
* **When a snooze ends** the phone says so, with the app closed too: one local notification per snoozed notification (`snoozeAlerts.ts`), with its own title,
  text and link. The server never pushes at the end of a snooze: `send-reminders` pushes a notification only when it makes it, so nobody is told twice.
  * It is replanned from the server's rows whenever they or the settings change, so snoozes made on another device are included once the app has been open.
    Dismissed, brought back, read, deleted or moved: the old one is cancelled.
  * None for a category that is off, for a phone where push was turned off, or without the permission (it never asks). In quiet hours it waits until they
    end, unless it is urgent and urgent ones may come through.
  * While the unlocked app is open it is a message at the bottom of the screen, with Open. On the phone's lock screen it says no more than a push does: for
    what LifeTrack has worked out itself about Finance, Jobs, Fitness or Health, with the whole-app lock or a lock on that module, only "Finance reminder:
    Open LifeTrack to see it", also while the module is unlocked. A lock that was switched on elsewhere counts from the next time the app is open.
  * Signing out cancels all of them. After a sign-in that only expired they stay, and are cancelled as soon as someone else signs in on that phone.
* Tapping a notification opens its screen through `src/lib/deepLinks.ts`. "Dismiss read" replaces the old "Clear read", which deleted for good.
* Quiet hours, smart notifications and categories are the account's own settings, so a change reaches the website. A save is built on the newest stored value
  and keeps keys the phone does not know. Desktop notifications are a browser matter and are not shown.
* Reminders can be given a priority and a note, and are flagged Overdue.
* Not on the phone: the priority and status filters, sorting, swipe to dismiss, and a separate Reschedule for reminders (edit does it). The phone app leaves
  *making* smart notifications to the server, apart from the Health ones, which it also makes itself while it is open.
* Tests: `apps/mobile/tests/notificationActions.test.ts`, `notificationSettings.test.ts`, `snoozeAlerts.test.ts`, `apps/mobile/tests-rn/notifications.test.tsx`,
  `snoozeAlerts.test.tsx`.

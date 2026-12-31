# Quick-log reminders

A notification that asks one question and has answer buttons. Tap a button and the answer is logged **in the background, without opening the app**.
Example: *"How much water did you drink?"* with **+250 ml**, **+500 ml**, **Skip**. A short "Logged 250 ml" message replaces it for a few seconds.

You make the list yourself, on the **website** (Notifications → Preferences → Quick-log reminders) or on the **phone** (More → Notifications → Preferences). It is the
same list: it is saved with your account in `user_settings.habit_prefs.quick_logs` (no new table, **no migration**). The notifications are delivered by the
**Android app**; the website only edits the list.

## What a reminder is

| Field | Meaning |
| --- | --- |
| Type | What it logs. Water, Mood or Sleep (see below). Only things that already have a one-tap log. |
| Question | The notification title. Up to 80 characters. Starts as the type's suggestion. |
| Buttons | The values, in order. You can add, change, remove and reorder them. Water can also use **your usual amounts** (the sizes you log most in the last 30 days, rounded to 50 ml). |
| Skip | A Skip button. **Android shows at most three buttons**, so with Skip you get two values; turn Skip off for three (swiping the notification away is also "skip"). |
| When | **Every N minutes** between a start and an end time (30, 45, 60, 90, 120, 180, 240), or at up to six **set times**. |
| Days | Which weekdays. |
| On | The switch. A new reminder starts off. |

| Type | Buttons are | Writes |
| --- | --- | --- |
| Water | ml, 1 to 5000 | `log_water(date, ml, time)` (a `water_logs` row and the day's total in one step; migration 0009). On a database without it, `add_water` raises just the day's total. |
| Mood | 1 to 5 ("Low (2)", "Good (4)", …) | `health_logs.mood` for today (needs migration **0034**). Only that column is written. |
| Sleep | hours, 1 to 16 in steps of 0.5 | `health_logs.sleep_minutes` for today. Only that column is written. |

## Design decisions

1. **Trigger: local scheduled notifications on the phone, not the `send-reminders` Edge Function.** Local works offline, needs nothing deployed, and has no
   per-minute server cost for a reminder every 30 minutes. The price: the phone cannot know about a drink logged on the web while the app is closed. That is handled
   three ways: the schedule is re-planned whenever the app opens or the day's data changes; a tap that reaches the goal (or answers the question) cancels the rest of
   today's reminders; and a reminder is never planned for a question that is already answered today. The server route stays possible later: Expo push accepts a
   `categoryId`, and the rules are pure functions in `packages/core/src/quickLog.js`.
2. **Buttons and the background tap.** Each set of buttons is a notification *category* (`setNotificationCategoryAsync`, id like `ql-water-250_500-s`), created when needed.
   Buttons are made with `opensAppToForeground: false`. On Android, expo-notifications runs a registered **background task** (`expo-task-manager`,
   `Notifications.registerTaskAsync`) when such a button is tapped and the app is closed or in the background; with the app open, a response listener does it. Both call the same handler
   (`apps/mobile/src/features/quicklog`), which ignores a tap it has already handled (the same tap can arrive on both paths). Task and listener are set up in `task.ts`,
   which the entry file `apps/mobile/index.ts` imports. Not `app/_layout.tsx`: Expo Router loads it only when a screen is drawn, which never happens in a background start (until
   2.9.61 it was there, and every tap with the app closed was lost). The listener is outside the components, so it also works while the app lock is closed. This needs a native build (`expo-task-manager` is new).
3. **Amounts.** From your list; or, for water with "usual amounts", from your own history with defaults (250, 500, then 100, 750, 1000). Near the goal, bigger amounts give
   way to exactly what is left.
4. **Existing settings are respected.** Quiet hours (`notification_settings.quiet`, even past midnight) drop reminders inside the window; the **Health** switch in
   Categories turns all three types off; notification permission is asked when you switch a reminder on, never at startup.
5. **Stops when done.** Water stops for the day at the water goal; Mood and Sleep stop for the day once logged. Outside the start/end time or the chosen days there is no reminder.

## How it works on the phone

`@lifetrack/core/quickLog` (pure, shared with the website) plans the moments (`planAll`) for a week, at most 100 in all. The service
(`quickLogService.ts`, all device parts injected) schedules one local notification per moment (`ql-<item>-<time>`), keeps its plan in AsyncStorage, and
schedules again only what changed. Each tap on a button, and each notification the server sends, also plans the days after it (`planAhead`), with the app closed. Without
either, and without opening LifeTrack, they end after that week.

**When the phone stops LifeTrack** (some do to save battery, or when it is swiped away), Android forgets the alarms and tells nobody. LifeTrack finds out the next time it is
opened (`takeMissed`): a reminder that is long due and still on Android's list was never shown. A message at the top of the next page says how many did not come, and leads to
the phone's own settings for LifeTrack.

After a tap on a drink the phone says how much it was all day. With the whole-app lock, or a lock on Health or Nutrition, it says only what was logged: whoever holds the
phone can read a notification.

Reminders are removed on sign-out and when everything is switched off. If a tap cannot be saved (no network, or the app lock / a module lock refuses it) the answer is kept
and added the next time the app is open and unlocked. A drink is looked for first: when only the server's answer got lost, it is there already.

## What was tested, and what was not

Logic and screens are covered by unit and component tests. GitHub also answers a reminder on Android 11 and 14 with the app closed, every night: it comes within half a
minute (on 31 December 2026 after one second), the drink is in the database once, after "Force stop" the reminders are back as soon as the app was open, and one that did not
come is told ([`apps/mobile/e2e`](../apps/mobile/e2e/README.md)).
**Not run on a real device:** the button layout, the channel sound, and delivery on an **OPPO A9 2020**. OPPO (ColorOS) and similar stop apps in the background and can
delay or drop alarms: in the phone's settings allow LifeTrack to run in the background and auto-start. The app plans its reminders with exact alarms. Use **Send a test
reminder** (edit a reminder) to check.

## Limits

- Android delivers; iOS and the website only edit the list.
- Up to 8 reminders; at most 100 scheduled notifications.
- A new reminder type needs a one-tap log that already exists in the data model (add it to `QUICK_TYPES` and `logOp`).

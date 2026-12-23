# Android home screen widget

"LifeTrack today": today's tasks and habits, today's water, the Life Score and the streak, on the Android home screen. Tick a task or habit, or add 250 ml of water,
**without opening the app**. Android only (iOS has no widget). No migration and no server change.

**Adding it:** hold an empty spot on the home screen → Widgets → LifeTrack → *LifeTrack today*. It starts at 4 × 3 cells and can be resized; a taller widget shows more rows.

| Part | Shows | Tap |
| --- | --- | --- |
| Header | "3 of 7 done" | Planner |
| Life Score, 7d | The 7-day Life Score, the period the web dashboard opens on (the phone's dashboard card is *today's* score) | Dashboard |
| Day streak | Days in a row with something done | Dashboard |
| Water | The day's total and goal | Food & Nutrition |
| +250 ml | | Logs a 250 ml drink with the time |
| Circle | Done or not | Ticks or un-ticks |
| Task or habit name | The Today agenda's order, finished ones last | Planner or Habits |

The numbers come from the shared functions the screens use (`todayAgenda`, `healthLogsWithDrinks`, `waterDay`, `lifeScore`, `activeDayStreak`), never from raw `health_logs.water_ml`.
Interviews, reminders and bills are left out: they cannot be completed with a tap.

## Privacy

- **With an app lock or a module lock switched on, the widget shows nothing and writes nothing**, even while the app happens to be unlocked. It says "LifeTrack is locked". A widget lives
  outside the app's lock screen and is redrawn only when code runs, so nothing could hide it at the moment the auto-lock time runs out. It covers module locks as a whole too, like the phone app itself, which asks for the PIN
  under either kind.
- Every redraw and every tap asks the server first (`security_state()`), before anything is downloaded or drawn. Signed out, or a session ended elsewhere: "Signed out". No answer: nothing is written.
- Signing out, or switching a lock on in the phone app, blanks the widget at once. A lock switched on **from another device** reaches it at the next update (up to 30 minutes, later in battery saving).
- The last snapshot (task and habit names, the numbers) is kept in the phone's encrypted storage (`expo-secure-store`), for one person, and deleted on sign-out, on lock and when the last widget is removed.
- The library draws the widget as an image in the app's private folder. Launchers read it through a content provider that other apps can call too, but only with the image's random 256-bit name. The images are replaced at every redraw.
  Android's own device backup may include that folder.

## When it updates

- When something it shows changes in the open app (gathered for 1.5 s, or at once when you leave the app), using the rows the app already has.
- After a tap on it, and after a drink logged from a quick-log notification.
- Every 30 minutes (Android's minimum). That run checks the lock and the date; it downloads the tables again only if the last download is over 2 hours old or the day changed, to spare mobile data.
- Light or dark follows the theme chosen in LifeTrack's settings, or the phone's when that is "system".

## When it cannot

| Case | What you see |
| --- | --- |
| Offline | The last update with "Offline. Showing the last update."; from an earlier day, "Can't update right now" |
| Tapped while offline | "Offline. That was not saved." and the tick goes back. Taps are **not** queued |
| No answer in time | "Could not confirm. Check in LifeTrack." |
| The first tap after midnight on a widget still showing yesterday | A habit is not checked in for the wrong day: "It is a new day. Tap again." A task is still completed |
| "+250 ml" tapped twice before it redraws | One drink. Android may deliver a tap twice, so each drawing's button counts once; "Saving…" means it can be tapped again |

## How it is built

`react-native-android-widget` 0.26.1: a config plugin (in `app.config.ts`) and a JavaScript handler that Android runs in the background. Expo's own `expo-widgets` was looked at first; on Android its documentation (SDK 58)
offers no way to run code from a tap while the app is closed. `apps/mobile/android` is **not committed**: `expo prebuild` generates it, so everything native comes from `app.config.ts`. The widget needs a new native build.

| File (`apps/mobile/`) | Does |
| --- | --- |
| `index.ts` | The entry file. Loads Expo Router, then the background handler. It cannot live in `app/_layout.tsx`: Expo Router loads route files only when the first screen is drawn, which never happens in a background start |
| `src/features/widget/snapshot.ts` | Pure: table rows → what is shown; checks what a tap brings back |
| `src/features/widget/widgetService.ts` | The rules: the gate, taps, offline, blanking. Device parts injected |
| `src/features/widget/TodayWidget.tsx` | The picture. No hooks (the library does not support them) |
| `src/features/widget/WidgetSync.tsx` | Beside the `Gate` in `app/_layout.tsx`: follows the open app |
| `src/features/widget/index.ts`, `register.ts` | Device wiring, background handler |

Writes go through the same operations as the screens (`api.setTaskStatus`, so a repeating task gets its next occurrence; `api.setHabitStatus`; `api.logWater`). Android stops the background job after 30 seconds, so each step has its own shorter limit.
The widget's `name` is a Java class: renaming it removes the widget from everyone's home screen.

Tests: `tests/widgetSnapshot.test.ts`, `tests/widgetService.test.ts`, `tests-rn/todayWidget.test.tsx`, and the registration in `tests/appConfig.test.ts`.

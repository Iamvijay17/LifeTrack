# Native features: push, deep links, icons

## How reminders reach your phone
```
reminders table ──(every minute)──▶ send-reminders Edge Function ──▶ notifications table (inbox, dedupe key)
                                                                  └─▶ Expo push service ──▶ APNs / FCM ──▶ your phone
```
* The function applies the **same rules as the apps** (`@lifetrack/core/reminders`, copied into `supabase/functions/_shared` by
  `node scripts/sync-function-core.mjs`; a test fails if the copy is stale), in **each user's own timezone**.
* It writes the notification with the dedupe key `reminder:<id>:<date>` and pushes **only when that row is new**.
* The apps are a **fallback**: their background runners wait 2 minutes after the due time, so the server always goes first.
  If the server job is not running, reminders still appear in the inbox (without a push) while an app is open.
* The same job raises the evening **"not logged today"** nudge (`src:log:<date>`, rules in `packages/core/src/logNudge.js`) for people with a phone
  registered, in the 15 minutes after their evening time. It reads only the last 9 days of transactions, food and health rows, and never a module that is
  behind a lock. Redeploy `send-reminders` after changing it.
* The same job raises **calendar alerts** (`cal:…`, rules in `packages/core/src/calendarAlerts.js`) for events and timed tasks, up to 15 minutes late. It needs
  migration `0041`; see [NOTIFICATIONS.md](NOTIFICATIONS.md) §7.
* The same job raises the **smart notifications** (`src:…`: tasks due, bills, habits left, interviews and the rest, rules in `packages/core/src/notificationSources.js`)
  for people with a phone registered. It needs no migration of its own; it uses `job_runs` (`0027`) to know where the last run stopped. See [NOTIFICATIONS.md](NOTIFICATIONS.md) §7.
* Local notifications are used for the focus-timer end and for the **quick-log reminders** (questions with answer buttons that log in the background, see [QUICK_LOG.md](QUICK_LOG.md)); both are device-local and work offline. So is the alert at the end of a snooze (see [NOTIFICATIONS.md](NOTIFICATIONS.md) §10).

## One-time setup (needs your accounts — none of this is in the repo)
1. **EAS project** — `cd apps/mobile && eas init`, then `eas env:create --name EAS_PROJECT_ID --value <id> --visibility plaintext` (push tokens need it).
2. **Android push (FCM v1)** — create a Firebase project, add the Android app (`com.iamvijay.lifetrack`), upload the FCM service-account key to EAS
   (`eas credentials`), and provide `google-services.json` as an EAS **file** secret named `GOOGLE_SERVICES_JSON`. Never commit it.
3. **iOS push (APNs)** — needs an Apple Developer account; EAS creates and stores the key (`eas credentials`). iOS push cannot be tested in the simulator.
4. **Database** — apply every migration in `supabase/migrations` in numeric order (the mobile app needs at least `0004_hardening.sql` for ownership guards and atomic functions, `0006_push_tokens.sql` for push tokens, `0007_savings_atomic.sql` and `0008_recurring_rules.sql`; the newer ones add the web features and are safe to apply too), or run `supabase/setup-all.sql` on a fresh project. All are additive.
5. **Edge Function**
   ```bash
   supabase secrets set CRON_SECRET=<a long random string>
   supabase functions deploy send-reminders --no-verify-jwt      # it authenticates with CRON_SECRET itself and fails closed
   # optional, only if "enhanced push security" is enabled in Expo:  supabase secrets set EXPO_ACCESS_TOKEN=<token>
   ```
6. **Schedule it** (Supabase SQL editor — *not* a migration, because it contains your URL and secret):
   ```sql
   create extension if not exists pg_cron;
   create extension if not exists pg_net;
   select vault.create_secret('<the same CRON_SECRET>', 'send_reminders_secret');
   select cron.schedule('send-reminders', '* * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/send-reminders',
       headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'send_reminders_secret')),
       body := '{}'::jsonb);
   $$);
   ```
   Check it with `select * from cron.job_run_details order by start_time desc limit 5;`.
7. **Auth redirects** — Supabase → Authentication → URL Configuration → add `lifetrack://**` and `exp+lifetrack://**`.
8. Rebuild the dev client (`eas build --profile development`) — new native modules were added.
9. **Home screen widget (Android)** — `react-native-android-widget` is a native module with a config plugin: it needs a new build. The entry file is `apps/mobile/index.ts` ([ANDROID_WIDGET.md](ANDROID_WIDGET.md)).
10. **App lock (fingerprint / face)** — `expo-local-authentication` and `expo-crypto` are native modules, and `expo-secure-store` now holds a biometric-protected key: make a **new build** (dev client and store); it cannot be delivered over the air. iOS needs `NSFaceIDUsageDescription`, which the `expo-local-authentication` plugin in `app.config.ts` sets; Android adds `USE_BIOMETRIC`. For the fingerprint part run `supabase/migrations/0014_device_keys.sql` and `supabase functions deploy device-key` ([APP_SECURITY.md](APP_SECURITY.md) §7). The PIN lock needs only `0012`.

## Deep links
Custom scheme `lifetrack://` (https universal links are not set up; they would need your domain, Apple Team ID and Android signing fingerprint).

| Link | Opens |
|---|---|
| `lifetrack://planner`, `/habits`, `/finance` | the tab |
| `lifetrack://module/<learning\|jobs\|fitness\|health\|focus\|notes\|goals\|analytics\|settings\|notifications\|routines\|time\|then-now\|security>` | that screen (with the tabs underneath, so Back works) |
| `lifetrack://auth-callback?code=…`, `lifetrack://reset-password?code=…` | email confirmation / password reset |
| anything else | not-found screen |

A link opened while signed out is remembered and followed after sign-in. Notification taps use the same mapping
(`webLinkToRoute`), because the server stores the web-style path (`/planner`, `/learning`, …) for both platforms.

## Permissions
| Permission | Why | When it is asked |
|---|---|---|
| Notifications (iOS prompt / Android 13+ `POST_NOTIFICATIONS`) | Reminder pushes; focus-timer end | Reminders: when you tap **Enable push notifications** (Notifications → Preferences). Timer: once, the first time you start a timer. Never on first launch. |
| Vibration (Android, normal permission) | Timer alert | — |
| Exact alarms (Android 12 and later: `USE_EXACT_ALARM`, on Android 12 itself `SCHEDULE_EXACT_ALARM`) | Reminders, snoozes and ends of timers at their minute. Without it Android gives an alarm up to three quarters of its waiting time late, an hour at most | — (allowed at installation; Google Play accepts it for calendar and alarm apps) |
| Internet | Supabase | — |
| Health Connect: read steps, sleep, weight (Android) | Import into Sleep & Health ([HEALTH_AUDIT.md](HEALTH_AUDIT.md), P2) | When you tap **Connect** in Sleep & Health → Health Connect. Each can be refused. Nothing is written, no background or older-history access |
No location, camera, contacts, microphone or tracking. Denied/blocked permission shows an explanation and an **Open phone settings** button.

## Health Connect (Android)
`react-native-health-connect` is a native module: it needs a **new build**. Its own Expo config plugin is not used, because that would send Android's "why does this app want this" link to the app's main screen, behind the app lock. The local Expo module `apps/mobile/modules/health-rationale` provides that page instead (both the Android 13 and the Android 14 way of opening it). `apps/mobile/android` is generated by `expo prebuild` and not committed, so native changes belong in `app.config.ts` or `apps/mobile/modules/`. The library needs `minSdkVersion` 26 (Android 8); Health Connect itself needs Android 9, and is a separate app from Google Play before Android 14.

**Publishing on Google Play** needs the Health apps declaration in the Play Console for the three read permissions, and the privacy policy with its Health Connect section online.

## Assets
Regenerate icons/splash from the brand mark: `cd apps/web && node scripts/generate-mobile-assets.mjs` (writes `apps/mobile/assets/`).

## Checked on an emulator, by hand (24 December 2026)
Since 31 December the main things are checked by GitHub every night and with every change of the phone app, on Android 11 and 14: [`apps/mobile/e2e`](../apps/mobile/e2e/README.md).

A debug build for x86_64 on a Pixel 6 emulator with **Android 12 (API 31)**, buttons at the bottom, against a local stand-in for the server (PGlite with this repo's
migrations and access rules) and sample data. The native part was built from 2.9.37 and the JavaScript came from Metro in production mode, on top of 2.9.40; the rows marked 2.9.47 were looked at again, or for the first time, on that version, on a 360 x 640 dp screen.

| Area | Seen working | Not covered |
|---|---|---|
| Saved copy | Files are written and hold no readable text. Home shows them before a slow server answers, about 6 s after the app's code starts. Nothing shows while locked. The offline line appears, and a tap on it loads again. Sign-out removes files and key. Planner waits for the server, so a form opens with the newest values | Secure hardware of a real phone |
| App lock | Turning on and off, changing the PIN, wrong PIN, the whole PIN pad on a 360 x 640 dp screen (lock screen and sheets), locking on leaving the app, cold start while locked, no server | Fingerprint and face |
| Snooze alert (2.9.47) | With the app closed, in the background and open; the tap opens the record, also from a cold start; bringing the notification back or dismissing it elsewhere takes the alert back | |
| Notification Center | Tabs, snooze with date and time, Undo, quiet hours | Push; the permission question (Android 13+) |
| Search | Keyboard opens by itself, a task and an event open, Back returns to the results | |
| Focus (2.9.47) | A session that ends without a connection is kept, also after closing the app, and *Save now* saves it once; *Stop & save* | |
| Edit forms (2.9.47) | A task, a transaction and a habit send only what was changed, and keep what changed on the server meanwhile | |
| Home (2.9.47) | A row in Upcoming opens its record, the overdue row opens today; Undo after ticking and after *Move to today* | |
| Date and time style (2.9.47) | 12-hour clock and month-first dates from the account, in lists, sheets, forms and the calendar | |
| Gym | Rest footer on a 360 x 640 dp screen with the keyboard open, +15 s, Skip, the notification in the background and the way back to the form; exercise progress, also with the largest text (2.9.47) | Set types, supersets and the ✓ that starts the rest: added later and only run in component tests |
| Calendar | Adding, changing and deleting events; a repeating one with *this*, *this and following* and *all*, for changing and for deleting | A few hundred events, TalkBack |
| Bills | Adding, marking paid, pausing | |
| Widget | Placing it, water and ticking a task, opening the app, water after the app's process had ended, blank while a lock is on. Since 31 December every night on Android 11 and 14, also after a restart ([e2e](../apps/mobile/e2e/README.md)) | Other launchers |
| Planner | Adding (repeat, notes, date picker), changing, completing a repeating task, reopening, deleting | |
| Habits | Adding, changing, ticking, rest day, archiving, deleting | |
| Finance | Transactions with a new category, search and filters, monthly and category budgets, a savings goal | Attachments, saving "Add funds" |
| Sleep & Health, Water | Water with a typed amount and time, a nap, the daily check-in, the daily log | |
| Nutrition | Searching, logging, changing and deleting a food; an own food | Barcode |
| Learning | Goal, topic, session by hand; the study timer goes on after the app was ended | |
| Jobs | Application, status, interview with a reminder, preparation list | Documents |
| Notes, Journal | Note with Markdown and preview, changing, deleting; a journal entry, with typed text kept while the entry changes elsewhere, and a question before deleting (2.9.47) | |
| Goals, Routines | Goal with milestones; adding, switching on and deleting a routine | A routine that runs (the server or the web does that) |
| Settings | Name, time zone, water goal, theme | Export, deleting the account |
| Saving without a connection (2.9.55, 25 December) | With the server stopped, with a server that never answers, and in airplane mode: tasks, a habit, a transaction, a note, the journal, a day log, sleep and food show at once and are counted; a body measurement in airplane mode only. One unreadable file per change, a second edit replaces its file, none left after sending. Everything goes out once and in order within half a minute, also after a force-stop | Choosing between two devices' values, a change the server refuses, signing out and a second account, lost answers for a bill, a savings goal and a job, gesture navigation, dark and light, large text, what still needs a connection |
| Opening without a connection (as in 2.9.58, 25 December) | Home opens with the last data when there is no lock, also with a sign-in that ran out a moment ago; it stays closed with an app lock, with only a module locked, and when the server has never answered here. A lock switched on elsewhere closes it at the first answer, and nothing is sent before the PIN. First start with and without a connection (app data wiped) | A sign-in that ran out long ago or was ended by the server |

**Still needs a real phone:** push, fingerprint and face, Health Connect (not part of Android 12), Android 13 and later, gesture navigation, makers that stop apps in the background,
speed, and the signed release build. Nothing has been run on an iPhone.

- **Timers rang late in the background (fixed on 31 December).** A 60 s rest was announced after 104 and 106 s, because from Android 12 on an alarm that is not exact may be delayed.
  The app has the permission for exact ones now.
- **One save could reach the server twice (seen on 2.9.55, fixed after 2.9.59).** When a connection that was being used again broke after the server had written, but before its
  answer arrived, OkHttp (Android's network library, with `retryOnConnectionFailure` on as React Native leaves it) sent the same request a second time by itself, and the app got a
  normal answer. `modules/send-once` marks every request body as "one shot", so it is not repeated once sending has begun; the app hears that the connection was lost, and
  `addOnce` or the offline queue looks first whether it arrived. Reading is still repeated. Checked on the emulator on 29 December with the app's own `fetch`: 3 of 3 sent twice with the old build, 0 of 3 with
  the module. The module needs a **new build**. Its test talks to a real socket and shows
  both ways: `cd apps/mobile/android && ./gradlew :send-once:testDebugUnitTest` (after `expo prebuild -p android`; CI does not run it).
- **Requests without a time limit (seen on 2.9.55, fixed in 2.9.58).** Android lets five requests at a time go to one server. If five get no answer, nothing else is sent, *Try now* does not help, and only
  switching the network off and on or starting the app again does. To see it: a server that accepts and never answers, pull Home to refresh, then let it answer only new requests.
  With the limit of 60 s that 2.9.58 has, the app went on by itself 59 s after the five were sent. A slow first download of more than 60 s was not tried.
- **Small things:** opened without a connection, Home says "Could not load" for a moment before the saved data shows; the journal says "Saved" while the entry only waits on the
  phone; signing in without a connection says "Nothing was saved yet".
- To repeat it: `expo prebuild -p android`, `gradlew assembleDebug -PreactNativeArchitectures=x86_64`, and an `EXPO_PUBLIC_SUPABASE_URL` that points at a local server.

## How fast the app opens
Measured on 31 December 2026 on GitHub's Android emulators, from the tap on the icon, with the app's process ended before each opening. **An emulator is not a phone**: these times say which version is
faster, not how long your phone takes. It was not measured on a real phone. How it is measured: [`apps/mobile/e2e`](../apps/mobile/e2e/README.md#how-fast-the-app-opens).

`main` against the finished change: the middle one of 16 openings with the server beside the app, and of 8 with a slow network (300 ms there and back), in milliseconds:

| | Android 11 before | after | Android 14 before | after |
|---|---|---|---|---|
| First frame | 1882 | 1531 | 1832 | 1482 |
| Home shows its rows (the saved copy) | 2326 | 1732 | 2018 | 1674 |
| The server's rows are there, and the app is at rest | 3246 | 2359 | 3410 | 2331 |
| First frame, slow network | 2303 | 1959 | 2134 | 1868 |
| Home shows its rows, slow network | 2630 | 2206 | 2263 | 2024 |
| The server's rows are there, slow network | 4794 | 4826 (no gain) | 4622 | 4553 (no clear gain) |

What made the difference, each measured on top of the one before. These come from an earlier run on slower machines (12 openings each; Home's rows after 3184 / 2973 ms before and 2267 / 2174
after), so they add up to more than the table above:

| Change | Gain with the server beside it (Android 11 / 14) |
|---|---|
| A module runs when it is first used, not all 2,300 at the start (`inlineRequires` in `metro.config.js`) | first frame 431 / 594 ms earlier; Home's rows not earlier |
| The sign-in is read from the key store once and then kept in memory (`remembering` in `chunkedStorage.ts`). Before, every request read and decrypted it again, in the same queue in which the server's answers wait | rows 513 / 422 ms earlier |
| Home's saved copy is read as soon as the lock has been answered, and the server is asked after that, half a second later at most (`openFor` and `read` in `savedCopy.ts`) | rows 429 / 304 ms earlier; with the slow network no clear gain |
| Answers that come together are drawn together (`inOneGo.ts`). Before, Home was drawn again for each of its tables | at rest 935 / 1142 ms earlier |

The app lock is as strict as before: nothing is mounted, read or decrypted before it has been answered. While the app runs, the sign-in now stays in its memory between
two requests; signing out removes it there and in the key store.

**What is left:** 0.7 to 1 second passes before the app's own code begins (Android starting the process and React Native), and most of the rest is the question to the server whether a lock is on, which must
come first. The release build already shrinks its native code (R8), so there is nothing to gain there.

## Device test checklist (for a real phone)
- [ ] Icon looks right on the home screen (iOS), in a circle and squircle launcher, and themed (Android 13+); splash dark/light.
- [ ] Notifications → Preferences → **Enable push** shows the OS prompt; granting registers the device (row in `device_push_tokens`).
- [ ] Create a reminder 2 minutes ahead; close the app; a push arrives at the right local time; tapping it opens the screen and marks it read.
- [ ] Same with the web app open on the due minute — the phone still gets the push.
- [ ] Reminder for an account in another timezone fires at that timezone's wall-clock time.
- [ ] Turn a reminder type off → no push; turn push off on the device → no push, inbox still fills.
- [ ] Sign out → no more pushes on this phone; sign in as another user → only their reminders.
- [ ] Start a focus timer, lock the phone → notification at the end; pause cancels it; in the foreground you get the in-app alert only (no duplicate banner).
- [ ] `npx uri-scheme open lifetrack://module/jobs --ios` (and `--android`) opens Jobs with working Back; same while signed out lands on Jobs after sign-in.
- [ ] iOS swipe-back on module screens; Android hardware Back from a module returns to the tab; Back on a tab root exits.
- [ ] Sheets/forms with the keyboard open on both platforms; Return moves Email → Password → Sign in.
- [ ] **App lock** (web lock on, or turn it on in More → Security & Privacy): cold start shows the lock screen and no app behind it (splash, then lock); a wrong PIN counts down the tries; the 5th locks entry for 30 s; a right PIN opens the app at the home tab; Finance, Journal and Notes have data without marking the phone *trusted*.
- [ ] **Without a connection, no app lock**: with airplane mode on, close LifeTrack completely and open it: Home shows with the last data. Tick a task and a habit, add a task and an expense: the line at the bottom counts them. Airplane mode off: within half a minute (at once with *Try now*) the line is gone, and each is on the web once, with the day on which it was made.
- [ ] The same with the app lock on: "Can't check your security settings", and nothing of the app shows. Then the other way round: opened in airplane mode without a lock, the lock switched on from the web, airplane mode off: within half a minute the lock screen comes up by itself.
- [ ] Auto-lock: *When I leave the app* locks as soon as you switch away (the app switcher should not show Finance: known gap, no privacy cover); *5 minutes* does not lock after 30 seconds away but does after 6 minutes; typing in a note for longer than the idle time does not lock; the biometric sheet itself does not lock the app.
- [ ] **Fingerprint / face** (Android with a fingerprint, iPhone with Face ID, and an iPhone with Touch ID if available): Turn on shows the system prompt once; the lock screen offers the sensor by itself and a cancelled prompt leaves the PIN pad; unlocking works; adding a fingerprint in the phone's settings turns it off with a clear message; turning the app lock off and on again requires setting it up again; removing the phone from the web (or another phone) makes the next try say so and fall back to the PIN.
- [ ] **Health Connect**: on Android 14+ and on an Android 9 to 13 phone (without the app installed, then with it): Connect shows the system dialog with steps, sleep and weight; its privacy link opens the LifeTrack page; allow only one, then *Allow more*; the first sync fills the last 30 days and matches the source app; syncing again adds nothing.
- [ ] Health Connect with two step sources (phone and watch): the day's total equals the one Health Connect shows. A night past midnight is on the morning's date; an afternoon sleep is a nap.
- [ ] Type a different weight and sync: it stays. Take the permissions back in Health Connect: the screen says so. Disconnect: values stay and syncing stops.
- [ ] With the app lock set to *When I leave the app*, tap Connect, answer the dialog, and unlock: the screen shows the connection as it is (connect again if the lock interrupted it).
- [ ] A tapped notification while locked opens the lock screen, then its screen after the unlock (once, not after every unlock).
- [ ] **Calendar** (More → Calendar): a full month fits a small phone without sideways scrolling, also with the largest text size; paging months and picking days is quick with a few hundred events; light and dark.
- [ ] Calendar form: the keyboard does not cover the focused field; the date, time and list sheets open over the form and close back to it (iOS especially); Save on a repeating event opens the *this / following / all* question over the form, Android Back on it returns to the form with everything typed.
- [ ] Calendar with TalkBack / VoiceOver: each day reads its date, "today", selected and the number of items; items read kind, title, time and "repeats"; the three choices read as radio buttons with their hint.
- [ ] An event made on the phone shows on the web within a few seconds, and the reverse; airplane mode keeps the loaded month and a save reports the failure with the form still filled.
- [ ] Tapping a calendar alert opens the calendar on that day (from a cold start, and while locked after the unlock).

## Building with EAS

There is no GitHub workflow for this; run it from `apps/mobile` with your Expo account:

1. Finish `eas init` (step 1 above).
2. Put the public values in EAS environment variables for each profile (`development`, `preview`, `production`):
   `EAS_PROJECT_ID`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (never a service-role key), plus the `GOOGLE_SERVICES_JSON` file secret.
3. `eas build --profile preview --platform android` for testers, `--profile production` for the stores.

Guards: a **production** build fails fast if `EAS_PROJECT_ID`, the Supabase URL or the anon key is missing, or if a secret-looking key was supplied as the public key (`app.config.ts`, covered by `tests/appConfig.test.ts`).

### Updating the sideloaded Android app (More → App updates)

The app checks a **private** Supabase Storage bucket (`app-releases`) for a newer build, downloads the APK with the signed-in session, verifies its SHA-256 and opens Android's installer. CI builds and uploads it after every merge that changes the app. The design, the secrets and the one-time steps are in [DEPLOYMENT.md](DEPLOYMENT.md) (*In-app update*). Only a platform administrator can read the bucket; other accounts see "Updates are not available for this account".
Why a private bucket and not GitHub Releases: the repository is public and the APK carries the project's Supabase URL and anon key.
Why not `expo-updates` / EAS Update: it replaces only the JavaScript, so a native change still needs an APK; it needs `expo-updates` in the build, an `updates.url` on Expo's service and a separate `eas update` after every change. The bucket check covers every kind of change. The two can be combined later.
Native pieces: `expo-file-system` (download with progress, SHA-256 of the file), `expo-intent-launcher` (open the installer) and the Android permission `REQUEST_INSTALL_PACKAGES`, so this needs a new build once. iOS is not supported (the row is hidden there).

Device checks (not covered by the automated tests, which fake the download, the checksum and the installer):
- [ ] Signed in as the administrator: More → App updates → Check shows the version CI uploaded, the size and the last-checked time; Download shows progress; the SHA-256 check passes; Android's install prompt opens; after confirming, the app restarts on the new version with the data intact.
- [ ] First install from this source: Android asks to allow installs from LifeTrack; after allowing, back in the app, Install opens the prompt again.
- [ ] A second account that is not an administrator: the row is gone from More; opening the screen says "Updates are not available for this account".
- [ ] Airplane mode: Check says "You are offline"; turning it off and Try again works. Switching to airplane mode halfway through a download shows "The download did not finish".
- [ ] Replace the APK in the bucket with a different file of the same size (without changing `latest.json`): the app says the file did not match, deletes it and never opens the installer.
- [ ] An APK signed with a different key: Android refuses with "App not installed"; the app's data is untouched.
- [ ] Automatic check: with the switch on, the first start of the day shows "Update available" on the More row; with the switch off nothing is requested.
- [ ] CI: merge a change under `apps/mobile`; after `CI` passes, `Android release` builds and uploads. Merge a docs-only change: it finishes in about a minute with "no app change".

Not included on purpose: store submission (`eas submit`) and over-the-air updates. `runtimeVersion` uses the `appVersion` policy so OTA can be added later without changing the native fingerprint rules; until `expo-updates` is installed (a native change that needs a new build), every release goes through a store build.

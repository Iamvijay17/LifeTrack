# The phone app on a real Android

`run.mjs` uses the phone app the way a person does, on an Android emulator, and looks in the database what arrived there. It runs on GitHub
(`.github/workflows/phone.yml`): every night, on demand (Actions → *Phone app on Android* → *Run workflow*), and for pull requests that change `apps/mobile`.

## What it covers
The unit and component tests have no Android underneath: no layout, no alarms, no notifications, and never a closed app. These checks do.

| Check | Why it is here |
|---|---|
| A wrong password, then the right one | the first thing anybody does |
| Every page opens with sample data, and shows no `NaN`, `undefined`, error, time of the 24-hour clock, button without a name for TalkBack, or texts that lie on each other | what only goes wrong in the released build: its JavaScript engine (Hermes) formats some things in another way than a browser |
| A habit paused on the web keeps its streak | the phone and the web count alike |
| A habit is made, ticked, and the tick taken back; a task is added and done | the daily things |
| **A reminder is answered with the app closed**: it comes within half a minute, the drink is saved, once | it was broken until 2.9.62: the button of a reminder saved nothing. And from Android 12 on reminders came minutes late |
| After "Force stop" the next reminder comes once the app was open again | Android forgets every alarm of an app that was stopped |
| A reminder that did not come is told, with the way to the phone's settings | phones that stop apps to save battery (OPPO and others): nothing else says so |
| Without a connection a tick is kept, also over the end of the app, and saved once later | the offline queue |
| An unexpected error (in a tap, in a promise, while a page is drawn) leaves the app open, says so, and arrives in the error log | React Native ends the whole app for the first and the last. `fault-page.tsx`, a page only this build has, breaks on purpose |
| Every page once more with Android's largest text size | rows that are too narrow for it |

It also says how fast the app opens. That is told and not judged: an emulator is not a phone.

**Not covered:** the home screen widget, push from the server, fingerprint and face, Health Connect, makers that end apps in the background, iPhones.

## How it works
- The app is built like a release (`assembleRelease`), for the emulator's processor, with `PHONE_TEST_BUILD=1`: only this build may talk to a server without https.
- Android 11 with a narrow screen (720 x 1600, 360 dp, as on older phones) and Android 14 (1080 x 2400, other rules for alarms and notifications), each on a machine of its own.
- The server is a local Supabase (`supabase start`) with this repository's migrations and access rules. `backend.mjs` refuses any other address.
- `device.mjs` finds texts and labels on the screen (`uiautomator dump`) and taps them (`adb shell input`). There is no test library.
- `close()` ends the app like Android does when it needs the memory (`kill -9`, which needs `adb root`): the alarms stay. `forceStop()` is Android's "Force stop": they go.
- Each run makes an account of its own, in a time zone where it is one o'clock in the afternoon.

Each run keeps a picture of every page for a week, in the artifact *phone-report*. When a check fails, the job's log says what was on the screen instead, and the artifact also has a picture of that and
Android's log.

## On your own computer
Start an emulator, `supabase start`, and build with the two `EXPO_PUBLIC_…` values of the workflow. Then:

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=… bash -c 'bash apps/mobile/e2e/start.sh && node apps/mobile/e2e/run.mjs'
```

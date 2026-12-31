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

`widget.mjs` does the same for the home screen widget, and restarts the phone:

| Check | Why it is here |
|---|---|
| The widget is placed through the launcher and shows today's tasks, habits and water, with the app closed | no other test has a launcher. The colour of a button is checked too: the widget is a picture, and its labels alone could be there without it |
| A habit, a task and water are saved by one tap on the widget with the app closed: once, also after a double tap. The app shows the habit done afterwards | **the first tap on a new widget did nothing** |
| A tap while the app is just starting for a redraw is saved, six times at other moments | such a tap was lost now and then |
| A name on the widget opens its page after Android has ended the app; the app's icon still opens Home | **links opened the Dashboard then** |
| With the app lock or a module lock on, switched on elsewhere, the widget shows nothing private and saves nothing | a widget lies outside the app's lock screen |
| After a restart of the phone, without opening the app: the widget draws again and saves, a reminder planned before comes at its minute, and its button saves | Android forgets every alarm and every widget's picture when it restarts |

`run.mjs` also says how fast the app opens. That is told and not judged: an emulator is not a phone.

**Not covered:** other launchers than Google's, push from the server, fingerprint and face, Health Connect, makers that end apps in the background, iPhones.

## How it works
- The app is built like a release (`assembleRelease`), for the emulator's processor, with `PHONE_TEST_BUILD=1`: only this build may talk to a server without https.
- Android 11 with a narrow screen (720 x 1600, 360 dp, as on older phones) and Android 14 (1080 x 2400, other rules for alarms and notifications), each on a machine of its own. The widget has two more machines: together it would take too long.
- The server is a local Supabase (`supabase start`) with this repository's migrations and access rules. `backend.mjs` refuses any other address.
- `device.mjs` finds texts and labels on the screen (`uiautomator dump`) and taps them (`adb shell input`). There is no test library.
- The widget is placed with a long press, like a person does it. The launcher only lets go of its list after a while, so the finger is held for two seconds first.
- `close()` ends the app like Android does when it needs the memory (`kill -9`, which needs `adb root`): the alarms stay. `forceStop()` is Android's "Force stop": they go.
- Each run makes an account of its own, in a time zone where it is one o'clock in the afternoon.

Each run keeps a picture of every page for a week, in the artifact *phone-report-run*. When a check fails, the job's log says what was on the screen instead, and the artifact also has a picture of that and
Android's log.

## How fast the app opens
`opening.mjs` compares versions of the app (`.github/workflows/phone-opening.yml`: Actions → *How fast the phone app opens* → *Run workflow*, with what to compare, such as
`main=origin/main here=HEAD`). The results so far are in [NATIVE.md](../../../docs/NATIVE.md#how-fast-the-app-opens).

- The app is built once, and the JavaScript of each version is put into that same app. **A change of the native part is therefore not compared.**
- The versions take turns on one emulator: in each of four rounds each is installed, opened once without counting, then four times with the server beside it and twice with a slow network. Every
  time the app's process was ended before. The table gives the middle value, and between which values half of them lie.
- `opening-marks.mjs` writes the lines the script waits for (`[opening] lock`, `[opening] rows` …) into the sources, only for these builds. "Home shows its rows" is the moment they are handed to Android.
- `slow-line.mjs` stands between the app and the server: it makes each round trip 300 ms longer and notes what was asked for and when.

## On your own computer
Start an emulator, `supabase start`, and build with the two `EXPO_PUBLIC_…` values of the workflow. Then:

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=… bash -c 'bash apps/mobile/e2e/start.sh && node apps/mobile/e2e/run.mjs && node apps/mobile/e2e/widget.mjs'
```

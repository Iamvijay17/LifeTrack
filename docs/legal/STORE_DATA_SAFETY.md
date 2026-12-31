# Store privacy answers (draft)

Derived from the code in this repository. Re-verify against the final build before submitting; a wrong answer can get an app rejected.

## Google Play — Data safety
| Question | Answer |
|---|---|
| Does the app collect or share user data? | Collects: **yes**. Shares with third parties for their own purposes: **no** (Supabase and Expo act as processors) |
| Data encrypted in transit | Yes (HTTPS) |
| Users can request deletion | Yes — in-app (*Settings > Delete account*) and via [support email] |
| Account creation | Email + password |
| Data types | **Personal info:** email address, name (display name). **Health and fitness:** health info (sleep, water, steps, weight, measurements), fitness info (workouts). **Financial info:** other financial info (user-entered transactions, budgets, savings goals). **Messages/Other user content:** notes, journal entries, tasks, goals. **Device or other IDs:** push token. **App activity:** in-app records the user creates |
| Purpose | App functionality, account management. **Not** advertising, analytics or personalisation by third parties |
| Health Connect | On Android the user may connect it to import steps, sleep and weight (**Health info**). Collected, linked to the account, optional, app functionality only, not shared |
| Optional? | All tracking data is user-provided or imported at the user's choice, and optional; email is required for an account; push token only if notifications are enabled |
| Ads / analytics SDKs | None |
| Required permissions | Notifications (Android 13+ `POST_NOTIFICATIONS`); exact alarms (`USE_EXACT_ALARM`, `SCHEDULE_EXACT_ALARM`: calendar alerts, reminders and timers at their minute); install packages (in-app update of the directly distributed APK); Health Connect read access: `READ_STEPS`, `READ_SLEEP`, `READ_WEIGHT`. No health write, background or history access. No location, camera, contacts, microphone or storage permission requested |

### Health apps declaration (Play Console, needed for the Health Connect permissions)
| Permission | Feature that needs it |
|---|---|
| `android.permission.health.READ_STEPS` | Fills in the day's steps in Sleep & Health, its charts and the steps goal |
| `android.permission.health.READ_SLEEP` | Fills in bedtime, wake time and naps, the sleep goal, regularity and sleep debt |
| `android.permission.health.READ_WEIGHT` | Fills in the day's weight, the weight trend and the target weight |

Feature category: fitness, sleep and weight tracking. Not a medical device, no research, no data sold or used for ads. The user can disconnect in the app, delete imported values and delete the account. The rationale page Android opens is in the app (`apps/mobile/modules/health-rationale`), and the privacy policy has a Health Connect section.

## Apple — App Privacy ("nutrition label")
Data **linked to the user**, used for **App Functionality** only; **not** used for tracking:
Contact Info (email, name) · Health & Fitness · Financial Info · User Content (notes, journal, tasks) · Identifiers (device push token).
"Data used to track you": **None**. No third-party advertising or analytics SDKs.

Other App Store items: **Account deletion** is available in-app (guideline 5.1.1(v)); `ITSAppUsesNonExemptEncryption` is `false` (standard HTTPS only);
on iPhone health data is user-entered, not read from HealthKit (the Health Connect import is Android only); privacy policy URL required (web route `/privacy`); support URL required.

## Age rating (draft answers)
No violence, gambling, user-generated content shared between users, web browsing or purchases. Suggested: 4+ / Everyone. Contains health and finance *tracking* (not advice).

## Region
Primary market: India. Both stores need the policy URL, a support contact and a content-rating questionnaire completed by the account holder.

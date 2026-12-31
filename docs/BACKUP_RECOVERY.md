# Backup & recovery

LifeTrack is cloud-first: the hosted database is the master copy. There are three layers of protection — the **provider's database backups**, the **user's own exports** (web only) and **git** for code and built-in data.

## 1. What needs backing up

| Asset | Where it lives | Protected by |
| --- | --- | --- |
| User data (45 tables) | Supabase Postgres | Supabase backups / PITR (configure; not in the repo) + user JSON export |
| Accounts and password hashes | Supabase Auth schema | Supabase backups |
| Sign-in, locks, keys, connections, logs | the tables in `NOT_IN_BACKUP` | Supabase backups only (**not** in the JSON export; push tokens re-register by themselves) |
| Built-in foods, exercises, defaults | Git (`packages/constants`, `apps/web/public/exercises`) | Git; exercise photos are hash-verified and restorable with `exercises:sync` |
| Migrations | `supabase/migrations`, `supabase/setup-all.sql` | Git |
| Edge Function code and the cron SQL | `supabase/functions`; cron SQL is **manual** and kept only in `docs/NATIVE.md` | Git; re-run the SQL when rebuilding a project |
| Secrets (`CRON_SECRET`, signing keys, Firebase file) | Supabase secrets, EAS, a local keystore | **Not backed up by the repo.** Losing the Android signing key means users cannot update the app (`scripts/release-android.sh` header) |

## 2. User export (web → Data Export, `/export`)

**JSON backup** (`BackupCard`, `services/backup.js`)

- Holds every row of the 44 `TABLES` plus `user_settings`, and the profile photo: `{app:'lifetrack', version:1, app_version, exported_at, profile, tables:{…}}`, one record per line.
- Read straight from the database, not the cache. Changes waiting on this device are sent first; if some still wait, the page says how many are not in the file. The number of rows of each table is
  compared with the database's own count, so a page that shifted or a lower row limit cannot leave anything out. If a module gets locked meanwhile, no file is made.
- Leaves out on purpose what is in `NOT_IN_BACKUP` (`packages/constants/src/schema.js`): sign-in and locks, connections and keys, audit history and technical logs. The page lists it.
- The file is plain, unencrypted JSON — store it somewhere private.
- The same file goes to Google Drive from the Integrations page, up to 25 MB.

`apps/web/tests/backupDatabase.test.js` runs all of this on the real migrations. A new table with a `user_id`, a new column, foreign key or unique index makes it fail until the backup knows it.

**CSV export** (`CsvCard`, `services/csv.js`): per table, 28 tables (see `EXPORTABLE`): the amount column is named after your currency; cells starting with `= + - @` are neutralised; a UTF-8 BOM is added for Excel; owner id omitted.
Reports can also be downloaded as CSV (Reports page).

**Mobile:** no export or restore UI (❌). Mobile-only users must use the web app with the same account.

## 3. Restore (web → Data Export → restore)

Restore is a **merge**, never a replace:

1. The file is checked before anything is written: ≤ 250 MB, `app` must be `lifetrack`, `version` ≤ 1, known tables, every row has an `id`. A file with fields or tables this version does not know is
   refused if a newer LifeTrack made it; otherwise unknown fields are left out and named. An older file loads: a field it does not have gets the database's default.
2. The account is read and compared with the file (`services/restorePlan.js`). A row is the one with the same unique key (`UNIQUES`: the topic "React", the health log of a day), else the one with its id,
   else new. Ids that change are replaced everywhere they stand, also in the workout plan, the Life Map and automations. A file from another account gets new ids, always the same ones.
3. Settings first (check-ins depend on the time zone), then `TABLES` in order, in chunks of 200. Rows that are already the same are not touched. Automations stay off until their past runs are back.
4. A lost connection is tried three more times. A row the database refuses is found by halving its chunk; the others go in.
5. The account is read again and compared, until nothing is missing. What was refused is listed with the reason.
6. The database's extra "created as" lines in `application_history` are removed.

Stopped half way (connection, closed page): the page and the next start of the app say so, and **the same file again continues**; nothing is lost or doubled.

Consequences: restoring into a non-empty account never deletes anything, items you deleted since the backup **come back**, and records you changed since go back to the backup's values. To get an exact
copy of a backup, erase first (§4) and then restore.

## 4. Erase all data

`EraseCard` (typed confirmation `ERASE`) deletes every record of all data tables (`TABLES`, children before parents) and keeps the account and `user_settings`. It applies to every signed-in device. It cannot be undone — download a JSON backup first.
In the browser it is done in, the encrypted copies, the changes still waiting to be sent, and the lists of recent searches and opened records go too. Without a connection, or while a module is locked, it does nothing at all.

**What stays:** the audit history, with the values the deleted records had, until **Erase history** on that page or the end of its time (730 days by default, [AUDIT_HISTORY.md](AUDIT_HISTORY.md)), and the log of sent webhooks for 30 days.

## 5. Delete the account

Settings → Account → Delete (web and mobile) calls RPC `delete_my_account`, which deletes the user from `auth.users`; every row cascades. Then the session is signed out, and the copies and waiting changes on that device are removed. There is no grace period or recovery.

## 6. Provider-level backup and recovery (recommended runbook)

1. Enable backups/PITR for the production project (Dashboard → Database → Backups). Take a manual backup before every migration run ([DEPLOY.md](DEPLOY.md)).
2. **Recover a table or the project:** restore from the dashboard (PITR/backup) into a new project, run any migrations newer than the backup, then point `VITE_SUPABASE_URL`/`EXPO_PUBLIC_SUPABASE_URL` at it (a rebuild is needed because the values are inlined).
3. **Rebuild from scratch:** create a project, run `supabase/setup-all.sql`, re-apply Auth settings ([RELEASE.md](RELEASE.md) §2), redeploy the Edge Function with a new `CRON_SECRET`, recreate the cron job ([NATIVE.md](NATIVE.md)), then restore data from users' JSON exports.
4. Roll back a bad migration only with a new forward migration; code rollbacks redeploy the previous build.
5. Practice the restore once; no restore drill has been performed in this repository's history.

## 7. Gaps

- No automatic scheduled export, no mobile export, no encrypted export, no per-module partial restore, no "replace" restore mode.
- Backup version is `1` with no migration path defined for future schema changes (`version` > 1 is rejected).
- A Google Drive backup is limited to 25 MB (`MAX_BODY` in the `google-integration` function).
- Cron SQL and secrets are not recoverable from the repository alone.

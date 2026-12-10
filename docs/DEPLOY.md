# Deploying LifeTrack

Nothing deploys automatically. Every release step is a manually started GitHub Actions workflow that targets a GitHub **Environment**
(`staging`, `production`). Put required reviewers on `production` (*Settings > Environments*).

## One-time setup per Environment
| Kind | Name | Used by |
|---|---|---|
| variable | `SUPABASE_PROJECT_REF` | db-migrate, deploy-functions |
| secret | `SUPABASE_ACCESS_TOKEN` (supabase.com/dashboard/account/tokens) | db-migrate, deploy-functions |
| secret | `SUPABASE_DB_PASSWORD` | db-migrate |

Never store the service-role key in GitHub for these workflows; none of them needs it.

## Database migrations — *Database migrations (manual)*
1. Run with `apply` **off** (dry run). Set `first_pending` to the first migration the target does not have yet (e.g. `0005`).
   The run (a) fails if any pending migration is destructive (drops, truncates, type rewrites, unqualified DELETE/UPDATE, renames),
   (b) shows local vs remote migration history, (c) shows what `supabase db push` would apply.
2. Read the plan. If it is right, run again with `apply` **on** (production also needs `confirm = apply-production` and reviewer approval).
3. A destructive migration needs a human decision twice: tick `allow_destructive` *and* put `-- lifetrack:allow-destructive <reason>` in the file
   (otherwise the PR check `pnpm check:migrations` fails). Take a backup first (*Dashboard > Database > Backups*).

**First use on an existing project.** If the project was created by pasting `supabase/setup-all.sql`, Supabase has no migration history
and `db push` would try to re-run `0001`. Mark what is already applied first, from your machine (`supabase link`, then):
```bash
supabase migration repair --status applied 0001 0002 0003 0004
```
(list exactly the versions already in the database) and run the dry run to confirm only the new ones are pending.

## Edge Functions — *Deploy Edge Functions (manual)*
Runs the reminder Deno tests, then deploys every function: `send-reminders`, `api`, `webhook-dispatch` and `google-oauth-callback` with `--no-verify-jwt`
(they check the caller themselves), `webauthn`, `device-key` and `google-integration` with the normal JWT check. Run the database migrations first.
Each function's secrets are listed in its `index.ts` header. Secrets (`CRON_SECRET`, optional `EXPO_ACCESS_TOKEN`)
are set once by hand (`supabase secrets set`, see NATIVE.md); the workflow never touches them. The pg_cron schedule is also a one-time manual SQL step.

## Web
The host (Vercel) builds and publishes every push to `main`; see DEPLOYMENT.md.

## Mobile
`scripts/release-android.sh` builds the APK on your machine (`--upload` adds it to the private bucket the in-app update reads; CI does the same after every merge that changes the app, see DEPLOYMENT.md). For EAS cloud builds see NATIVE.md.

## Suggested release order
migrations (dry run, apply) -> Edge Function -> web -> mobile build. Migrations are additive and the apps tolerate the old schema, so a
partial rollout is safe. Roll back application code by redeploying the previous build; roll back a migration only with a new forward migration.

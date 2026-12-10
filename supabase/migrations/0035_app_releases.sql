-- 0035: a PRIVATE Storage bucket for the sideloaded Android app (the in-app "Check for update"). ADDITIVE and idempotent: it creates one bucket and one
-- policy and touches no table of the app.
--
-- Why private: the repository is public and the APK carries this project's Supabase URL and anon key, so it must not be downloadable by anyone.
--   * Read:  only a platform administrator (the same people as System Health, public.is_platform_admin() from 0027) can read objects in the bucket.
--            The app asks for a short-lived signed URL with the signed-in session; Storage applies this policy when it signs.
--   * Write: nobody from a client. There is no insert / update / delete policy, so only the service role (CI, scripts/app-release.mjs) can upload.
--   * Nothing is public: no anonymous policy, and the bucket is forced to public = false on every run.
-- Who the administrator is is data (public.platform_admins), never written in this repository.
--
-- Skipped with a notice where Supabase Storage is not installed (a bare Postgres), so the rest of the migrations still run there.
-- The size limit is the bucket's own cap. The project-wide Storage limit (50 MB on the Free plan) still applies on top of it.
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice '0035: Supabase Storage is not installed here, so the app-releases bucket was not created.';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('app-releases', 'app-releases', false, 209715200, array['application/vnd.android.package-archive', 'application/json'])
  on conflict (id) do update
    set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists app_releases_admin_read on storage.objects;
  create policy app_releases_admin_read on storage.objects
    for select to authenticated
    using (bucket_id = 'app-releases' and public.is_platform_admin());
end $$;

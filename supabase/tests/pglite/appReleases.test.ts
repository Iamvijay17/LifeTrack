import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from './helpers'

// 0035_app_releases.sql: the private bucket that holds the sideloaded Android APK. Only a platform administrator may read it; clients never write it.
const SQL = readFileSync(new URL('../../migrations/0035_app_releases.sql', import.meta.url), 'utf8')

let ctx: Awaited<ReturnType<typeof createDb>>
let admin: string
let member: string
beforeAll(async () => {
  ctx = await createDb()
  admin = await ctx.newUser('admin@example.com')
  member = await ctx.newUser('member@example.com')
  await ctx.db.query(`insert into platform_admins (user_id) values ($1)`, [admin])
  // What CI uploads (as the service role), plus an object in another bucket that the policy must not expose.
  await ctx.db.exec(`insert into storage.buckets (id, name) values ('other', 'other')`)
  await ctx.asService(async (q) => {
    await q(`insert into storage.objects (bucket_id, name) values ('app-releases', 'latest.json'), ('app-releases', 'LifeTrack-2.9.12.apk'), ('other', 'secret.txt')`)
  })
})
afterAll(async () => { await ctx.db.close() })

const names = (q: Parameters<Parameters<typeof ctx.asUser>[1]>[0]) => q(`select name from storage.objects order by name`).then((r) => r.rows.map((x) => x.name as string))

describe('app-releases bucket', () => {
  it('exists, is private, and only takes an APK or JSON', async () => {
    const { rows } = await ctx.q(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'app-releases'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].public).toBe(false)
    expect(Number(rows[0].file_size_limit)).toBe(209715200)
    expect(rows[0].allowed_mime_types).toEqual(['application/vnd.android.package-archive', 'application/json'])
  })

  it('lets an administrator read its objects, and only those', async () => {
    expect(await ctx.asUser(admin, names)).toEqual(['LifeTrack-2.9.12.apk', 'latest.json'])
  })

  it('shows nothing to a signed-in person who is not an administrator, and nothing to an anonymous request', async () => {
    expect(await ctx.asUser(member, names)).toEqual([])
    expect(await ctx.asAnon(names)).toEqual([])
  })

  it('does not let anyone but the service role write, not even an administrator', async () => {
    for (const who of [admin, member]) {
      expect(await ctx.fails(ctx.asUser(who, (q) => q(`insert into storage.objects (bucket_id, name) values ('app-releases', 'evil.apk')`)))).toMatch(/row-level security/)
      // An update or delete that RLS hides matches no rows.
      const upd = await ctx.asUser(who, (q) => q(`update storage.objects set name = 'x' where bucket_id = 'app-releases'`))
      expect(upd.affectedRows ?? 0).toBe(0)
      const del = await ctx.asUser(who, (q) => q(`delete from storage.objects where bucket_id = 'app-releases'`))
      expect(del.affectedRows ?? 0).toBe(0)
    }
    expect(await ctx.asService((q) => q(`select count(*)::int as n from storage.objects where bucket_id = 'app-releases'`)).then((r) => r.rows[0].n)).toBe(2)
    expect(await ctx.asAnon(async (q) => ctx.fails(q(`insert into storage.objects (bucket_id, name) values ('app-releases', 'evil.apk')`)))).toMatch(/row-level security/)
  })

  it('stops being readable the moment the person stops being an administrator', async () => {
    await ctx.db.query(`delete from platform_admins where user_id = $1`, [admin])
    expect(await ctx.asUser(admin, names)).toEqual([])
    await ctx.db.query(`insert into platform_admins (user_id) values ($1)`, [admin])
    expect(await ctx.asUser(admin, names)).toHaveLength(2)
  })

  it('has exactly one policy for the bucket, a read policy for signed-in users', async () => {
    const { rows } = await ctx.q(`select policyname, cmd, roles::text as roles from pg_policies where schemaname = 'storage' and tablename = 'objects'`)
    expect(rows).toEqual([{ policyname: 'app_releases_admin_read', cmd: 'SELECT', roles: '{authenticated}' }])
  })

  it('can be run again, and a run puts back a bucket someone made public', async () => {
    await ctx.db.exec(`update storage.buckets set public = true where id = 'app-releases'`)
    await ctx.db.exec(SQL)
    await ctx.db.exec(SQL)
    expect((await ctx.q(`select public from storage.buckets where id = 'app-releases'`)).rows[0].public).toBe(false)
    expect((await ctx.q(`select count(*)::int as n from pg_policies where schemaname = 'storage'`)).rows[0].n).toBe(1)
  })

  it('is skipped, not failed, where Supabase Storage is not installed', async () => {
    const bare = new PGlite()
    try {
      await expect(bare.exec(SQL)).resolves.toBeDefined()
    } finally {
      await bare.close()
    }
  })
})

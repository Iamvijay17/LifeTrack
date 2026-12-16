import { describe, expect, it, vi } from 'vitest'
import { BLANK_FORM, formToRow, previewBanner, rowToForm } from '@/features/smart/announcementForm'
import {
  deleteAnnouncement,
  fetchAnnouncements,
  listAllAnnouncements,
  saveAnnouncement,
  setAnnouncementEnabled,
  subscribeAnnouncements,
} from '@/features/smart/announcements'

// The announcements the apps read, and the form an administrator writes them with. The database refuses anything wrong too; these checks keep a bad
// announcement from ever being sent, and keep a failing read from ever reaching a person.

/** A stand-in for the Supabase client: every step returns the chain, and awaiting it yields `result`. */
const chain = (result) => {
  const q = {}
  for (const m of ['select', 'or', 'order', 'limit', 'update', 'insert', 'delete', 'eq', 'single']) q[m] = vi.fn(() => q)
  q.then = (res, rej) => Promise.resolve(result).then(res, rej)
  return q
}
const client = (result) => {
  const q = chain(result)
  return { from: vi.fn(() => q), q, channel: vi.fn(), removeChannel: vi.fn() }
}

describe('reading announcements', () => {
  it('returns the live rows and asks only for ones that have not ended', async () => {
    const c = client({ data: [{ key: 'a' }], error: null })
    expect(await fetchAnnouncements(c)).toEqual([{ key: 'a' }])
    expect(c.from).toHaveBeenCalledWith('announcements')
    expect(c.q.or.mock.calls[0][0]).toMatch(/^ends_at\.is\.null,ends_at\.gt\./)
  })
  it('is empty, never an error, when there is no project or the table is missing', async () => {
    expect(await fetchAnnouncements(null)).toEqual([])
    expect(await fetchAnnouncements(client({ data: null, error: { message: 'relation does not exist' } }))).toEqual([])
    expect(await fetchAnnouncements(client({ data: null, error: null }))).toEqual([])
  })
  it('listens for changes and stops when asked', () => {
    const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
    const c = { channel: vi.fn(() => channel), removeChannel: vi.fn() }
    const off = subscribeAnnouncements(() => {}, c)
    expect(channel.on).toHaveBeenCalledWith('postgres_changes', expect.objectContaining({ table: 'announcements' }), expect.any(Function))
    off()
    expect(c.removeChannel).toHaveBeenCalledWith(channel)
    expect(subscribeAnnouncements(() => {}, null)()).toBeUndefined()
  })
})

describe('managing announcements', () => {
  it('lists everything, newest first', async () => {
    const c = client({ data: [{ id: 1 }], error: null })
    expect(await listAllAnnouncements(c)).toEqual([{ id: 1 }])
    expect(c.q.order).toHaveBeenCalledWith('created_at', { ascending: false })
  })
  it('inserts a new one and updates an existing one, sending only known columns', async () => {
    const c = client({ data: { id: 9 }, error: null })
    await saveAnnouncement({ key: 'k', title: 'T', kind: 'promo', evil: 'x', created_by: 'someone-else' }, null, c)
    expect(c.q.insert).toHaveBeenCalledWith({ key: 'k', title: 'T', kind: 'promo' })
    await saveAnnouncement({ key: 'k', title: 'T2' }, 9, c)
    expect(c.q.update).toHaveBeenCalledWith({ key: 'k', title: 'T2' })
    expect(c.q.eq).toHaveBeenCalledWith('id', 9)
  })
  it('switches one off and deletes one', async () => {
    const c = client({ data: { id: 3 }, error: null })
    await setAnnouncementEnabled(3, false, c)
    expect(c.q.update).toHaveBeenCalledWith({ enabled: false })
    await deleteAnnouncement(3, c)
    expect(c.q.delete).toHaveBeenCalled()
  })
  it('turns a database error into an error the form can show', async () => {
    await expect(
      saveAnnouncement({ key: 'k' }, null, client({ data: null, error: { message: 'new row violates row-level security policy' } })),
    ).rejects.toThrow()
  })
})

describe('the announcement form', () => {
  const good = { ...BLANK_FORM, key: 'spring-sale', title: 'Spring sale', body: 'Save on Pro', link: '/finance', cta_label: 'See offer' }
  it('turns a good form into a row', () => {
    const { row, valid } = formToRow(good)
    expect(valid).toBe(true)
    expect(row).toMatchObject({
      key: 'spring-sale',
      kind: 'promo',
      title: 'Spring sale',
      priority: 20,
      enabled: true,
      audience: {},
      cta_primary: { label: 'See offer', action: { type: 'route', to: '/finance' } },
    })
  })
  it('says what is wrong, field by field', () => {
    const { errors, valid } = formToRow({
      ...BLANK_FORM,
      key: 'Bad Key!',
      title: '',
      link: 'javascript:alert(1)',
      cta_label: 'Go',
      priority: '500',
      rollout: '0',
      web: false,
      mobile: false,
      starts: '2026-12-10',
      ends: '2026-12-01',
    })
    expect(valid).toBe(false)
    expect(Object.keys(errors).sort()).toEqual(['ends', 'key', 'link', 'priority', 'rollout', 'title', 'web'])
  })
  it('only a route or an https link may be a button', () => {
    expect(formToRow({ ...good, link: 'http://insecure.example' }).errors.link).toBeTruthy()
    expect(formToRow({ ...good, link: '//evil.example' }).errors.link).toBeTruthy()
    expect(formToRow({ ...good, link: 'https://ok.example/page' }).valid).toBe(true)
  })
  it('targets one app, an account age and a rollout when asked', () => {
    const { row } = formToRow({ ...good, web: false, min_age: '7', rollout: '25' })
    expect(row.audience).toEqual({ platforms: ['mobile'], min_account_age_days: 7, rollout_percent: 25 })
  })
  it('round-trips a row through the form', () => {
    const { row } = formToRow({ ...good, web: true, mobile: false, min_age: '3', starts: '2026-12-01', ends: '2026-12-31' })
    const back = rowToForm(row)
    expect(back).toMatchObject({
      key: 'spring-sale',
      link: '/finance',
      cta_label: 'See offer',
      web: true,
      mobile: false,
      min_age: '3',
      starts: '2026-12-01',
      ends: '2026-12-31',
      priority: '20',
    })
  })
  it('editing keeps what the form does not show: targeting, the second button and exact times', () => {
    const stored = {
      key: 'x',
      kind: 'update',
      title: 'Upd',
      body: '',
      priority: 20,
      cta_primary: { label: 'What changed', action: { type: 'modal', modal: 'whats-new' } },
      cta_secondary: { label: 'Later', action: { type: 'dismiss' } },
      audience: { max_version: '2.9.20', onboarding_done: true, max_account_age_days: 30, platforms: ['web'] },
      starts_at: '2026-12-20T02:00:00+00:00',
      ends_at: '2026-12-20T04:00:00+00:00',
    }
    const { row, valid, errors } = formToRow({ ...rowToForm(stored), title: 'Upd, typo fixed' })
    expect(errors).toEqual({})
    expect(valid).toBe(true)
    expect(row).toMatchObject({
      title: 'Upd, typo fixed',
      cta_primary: stored.cta_primary,
      cta_secondary: stored.cta_secondary,
      audience: stored.audience,
      starts_at: stored.starts_at,
      ends_at: stored.ends_at,
    })
    // What the person did change on the form is written.
    const moved = formToRow({ ...rowToForm(stored), ends: '2026-12-25', mobile: true, link: '/goals', cta_label: 'Go' }).row
    expect(moved.starts_at).toBe(stored.starts_at)
    expect(moved.ends_at).not.toBe(stored.ends_at)
    expect(moved.cta_primary).toEqual({ label: 'Go', action: { type: 'route', to: '/goals' } })
    expect(moved.audience).toEqual({ max_version: '2.9.20', onboarding_done: true, max_account_age_days: 30 })
  })

  it('previews an announcement limited to part of the people', () => {
    expect(previewBanner(formToRow({ ...good, rollout: '50' }).row)).toMatchObject({ title: 'Spring sale' })
  })

  it('previews what the apps would show, or nothing for an invalid row', () => {
    expect(previewBanner(formToRow(good).row)).toMatchObject({ title: 'Spring sale', kind: 'promo' })
    expect(previewBanner({ ...formToRow(good).row, title: '' })).toBeNull()
  })
})

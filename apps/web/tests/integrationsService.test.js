import { beforeEach, describe, expect, it, vi } from 'vitest'

// services/integrations.js is the browser's only way to reach Google: every call goes through the `google-integration` Edge Function. The Integration
// Center page tests mock this module, so this drives the real one against a recording stand-in for the Supabase client.

const h = vi.hoisted(() => ({ sb: null, demo: false, invoke: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return h.sb
  },
  isSupabaseConfigured: true,
  createVerifierClient: () => null,
}))
vi.mock('@/services/demo', () => ({ isDemo: () => h.demo }))

const { PROVIDERS, integrations } = await import('@/services/integrations')

beforeEach(() => {
  h.demo = false
  h.invoke = vi.fn(async () => ({ data: {}, error: null }))
  h.sb = { functions: { invoke: (...a) => h.invoke(...a) } }
})
const answer = (data) => h.invoke.mockResolvedValue({ data, error: null })
const body = () => h.invoke.mock.calls.at(-1)[1].body

describe('the providers on offer', () => {
  it('describes what each one can and cannot do', () => {
    expect(Object.keys(PROVIDERS)).toEqual(['google_calendar', 'google_drive'])
    for (const [key, p] of Object.entries(PROVIDERS)) {
      expect(p.key).toBe(key)
      expect(p.name).toMatch(/^Google /)
      expect(p.permissions.length).toBeGreaterThan(0)
    }
  })
})

describe('each call goes to the one Edge Function with a plain request body', () => {
  it('capabilities, start, finish, disconnect', async () => {
    answer({ google: true })
    expect(await integrations.capabilities()).toEqual({ google: true })
    expect(h.invoke.mock.calls[0][0]).toBe('google-integration')
    expect(body()).toEqual({ action: 'capabilities' })

    answer({ url: 'https://accounts.google.test/consent' })
    expect(await integrations.start('google_drive')).toBe('https://accounts.google.test/consent')
    expect(body()).toEqual({ action: 'start', provider: 'google_drive' })

    answer({ provider: 'google_calendar' })
    expect(await integrations.finish('code-1', 'state-1')).toBe('google_calendar')
    expect(body()).toEqual({ action: 'finish', code: 'code-1', state: 'state-1' })

    answer({ ok: true })
    expect(await integrations.disconnect('google_calendar')).toEqual({ ok: true })
    expect(body()).toEqual({ action: 'disconnect', provider: 'google_calendar' })
  })
  it('calendars and calendar sync', async () => {
    answer({ calendars: [{ id: 'c1' }] })
    expect(await integrations.calendars()).toEqual([{ id: 'c1' }])
    expect(body()).toEqual({ action: 'calendars', provider: 'google_calendar' })

    answer({ pulled: 2 })
    expect(await integrations.syncCalendar('c1', [{ id: 'e1', keep: 'mine' }])).toEqual({ pulled: 2 })
    expect(body()).toEqual({
      action: 'calendar-sync',
      provider: 'google_calendar',
      calendarId: 'c1',
      resolutions: [{ id: 'e1', keep: 'mine' }],
    })
  })
  it('Drive backups: save, list, download', async () => {
    answer({ file: { id: 'f1' } })
    expect(await integrations.backup('{"data":1}')).toEqual({ id: 'f1' })
    expect(body()).toEqual({ action: 'drive-backup', provider: 'google_drive', text: '{"data":1}' })

    answer({ files: [{ id: 'f1' }, { id: 'f2' }] })
    expect(await integrations.backups()).toHaveLength(2)
    expect(body()).toEqual({ action: 'drive-list', provider: 'google_drive' })

    answer({ text: 'backup text' })
    expect(await integrations.downloadBackup('f1')).toBe('backup text')
    expect(body()).toEqual({ action: 'drive-download', provider: 'google_drive', fileId: 'f1' })
  })
})

describe('when it cannot be done', () => {
  it('refuses in demo mode without calling anything: it would act on the real Google account', async () => {
    h.demo = true
    await expect(integrations.capabilities()).rejects.toThrow(/demo mode/)
    expect(h.invoke).not.toHaveBeenCalled()
  })
  it('refuses in the in-browser dev mode, which has no project to connect to', async () => {
    h.sb = null
    await expect(integrations.start('google_drive')).rejects.toThrow(/in-browser dev mode/)
  })
  it('passes on the short message our own function wrote, with its code', async () => {
    h.invoke.mockResolvedValue({
      data: null,
      error: { context: { json: async () => ({ error: 'not_connected', message: 'Connect Google Calendar first.' }) } },
    })
    const err = await integrations.calendars().catch((e) => e)
    expect(err.message).toBe('Connect Google Calendar first.')
    expect(err.code).toBe('not_connected')
  })
  it('falls back to a generic message when the answer has no readable body', async () => {
    h.invoke.mockResolvedValue({ data: null, error: { context: { json: async () => Promise.reject(new Error('not json')) } } })
    const err = await integrations.backups().catch((e) => e)
    expect(err.message).toBe('The integration service could not do that.')
    expect(err.code).toBeUndefined()

    h.invoke.mockResolvedValue({ data: null, error: { context: { json: async () => ({}) } } })
    expect((await integrations.backups().catch((e) => e)).message).toBe('The integration service could not do that.')
  })
  it('says the service is unreachable when there was no answer at all (network, not deployed, CORS)', async () => {
    h.invoke.mockResolvedValue({ data: null, error: { message: 'Failed to send a request to the Edge Function' } })
    const err = await integrations.capabilities().catch((e) => e)
    expect(err.code).toBe('unreachable')
    expect(err.message).toMatch(/not reachable/)
  })
})

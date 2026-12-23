import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, mergeNotificationSettings, notificationSettings } from '@lifetrack/core/notifications'
import { createSettingsWriter } from '../src/features/notifications/settingsWriter'
import { setup } from './helpers'

const QUIET = { enabled: true, from: '23:00', to: '06:30', allow_urgent: false }
const world = async (row?: object) => {
  const { store, tables } = setup()
  if (row) await store.upsert('user_settings', row as any, { onConflict: 'user_id' })
  return { store, writer: createSettingsWriter(store as any), saved: () => tables.user_settings[0] }
}

describe('saving notification settings from the phone', () => {
  it('round trip: what is saved reads back the same, in the complete shape the website writes', async () => {
    const { writer, saved } = await world({ notification_settings: {} })
    await writer.update({ quiet: QUIET, morning: '07:15', lead_minutes: 120 })
    const expected = { ...DEFAULT_SETTINGS, quiet: QUIET, morning: '07:15', lead_minutes: 120 }
    expect(saved().notification_settings).toEqual(expected)
    expect(notificationSettings(saved().notification_settings)).toEqual(expected)
  })
  it('keeps keys it does not know, inside quiet too, and the desktop switch that only the website shows', async () => {
    const { writer, saved } = await world({ notification_settings: { desktop: true, digest: { day: 1 }, quiet: { ...QUIET, days: [1, 2] } } })
    await writer.update({ quiet: { ...QUIET, from: '22:30' } })
    expect(saved().notification_settings).toMatchObject({ desktop: true, digest: { day: 1 }, quiet: { from: '22:30', to: '06:30', days: [1, 2] } })
  })
  it('two quick changes both survive', async () => {
    const { writer, saved } = await world({ notification_settings: {}, notification_prefs: { task: true, future: true } })
    await Promise.all([writer.update({ smart: false }), writer.update({ evening: '21:00' }), writer.setCategory('task', false), writer.setCategory('job', false)])
    expect(saved().notification_settings).toMatchObject({ smart: false, evening: '21:00' })
    expect(saved().notification_prefs).toMatchObject({ task: false, job: false, future: true })
  })
  it('writes nothing when the stored settings could not be loaded, and the next save still works', async () => {
    const { store, saved } = await world({ notification_settings: { digest: 1 } })
    let down = true
    const writer = createSettingsWriter({ ...store, refetch: async () => { if (down) throw new Error('No connection') } } as any)
    await expect(writer.update({ smart: false })).rejects.toThrow('No connection')
    expect(saved().notification_settings).toEqual({ digest: 1 })
    down = false
    await writer.update({ smart: false })
    expect(saved().notification_settings).toMatchObject({ digest: 1, smart: false })
  })
  it('starts from the defaults for an account without settings or with malformed ones', async () => {
    const { writer, saved } = await world()
    await writer.update({ smart: false })
    expect(saved().notification_settings).toEqual({ ...DEFAULT_SETTINGS, smart: false })
    for (const bad of [null, 'x', [1], { quiet: 'y' }]) expect(mergeNotificationSettings(bad, {})).toEqual(DEFAULT_SETTINGS)
  })
})

// Saving notification settings with the real data store and the real offline queue, against a small server another device can also write to.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { notificationSettings } from '@lifetrack/core/notifications'

const net = vi.hoisted(() => ({ online: true, row: null, tick: 0, delays: [], fail: null }))

/** Postgres stores jsonb with its keys sorted, so what comes back is in another order than what was sent. */
const jsonb = (v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(
        Object.keys(v)
          .sort((a, b) => a.length - b.length || (a < b ? -1 : 1))
          .map((k) => [k, jsonb(v[k])]),
      )
    : v
const write = (patch) => {
  net.row = {
    id: 's1',
    user_id: 'u1',
    ...net.row,
    ...jsonb(patch),
    updated_at: new Date(Date.UTC(2026, 0, 1) + ++net.tick * 1000).toISOString(),
  }
  return structuredClone(net.row)
}
const gate = async () => {
  if (!net.online) throw new AppError("Can't reach the server.", { isNetwork: true })
  if (net.fail) throw net.fail
  if (net.failOnce) {
    const e = net.failOnce
    net.failOnce = null
    throw e
  }
}
vi.mock('@/services/db', () => ({
  isDevMode: false,
  db: {
    list: async () => (await gate(), net.row ? [structuredClone(net.row)] : []),
    get: async () => (await gate(), structuredClone(net.row)),
    find: async () => (await gate(), net.row ? [structuredClone(net.row)] : []),
    insert: async (_t, rows) => {
      await gate()
      if (net.row) throw new AppError('That record already exists.', { code: '23505' }) // one row per person
      return [write(rows[0])]
    },
    upsert: async (_t, rows) => {
      await gate()
      const wait = net.delays.shift()
      if (wait) await new Promise((r) => setTimeout(r, wait))
      return [write(rows[0])]
    },
    update: async (_t, _id, patch) => (await gate(), write(patch)),
    subscribe: () => () => {},
  },
}))

import { AppError } from '@/services/errors'
import * as store from '@/hooks/store'
import * as sync from '@/sync'
import * as idbMod from '@/sync/idb'
import * as vault from '@/sync/vault'
import * as outbox from '@/sync/outbox'
import { useNotificationSettings } from '@/features/notifications/useNotificationSettings'

const setOnline = (v) => (net.online = v)
const saved = () => net.row.notification_settings
const open = async (row) => {
  write(row)
  await sync.start('u1')
  await sync.syncNow()
  const { result } = renderHook(() => useNotificationSettings())
  await waitFor(() => expect(result.current.loaded).toBe(true))
  return result
}

beforeEach(() => {
  Object.assign(net, { online: true, row: null, delays: [], fail: null, failOnce: null })
  globalThis.indexedDB = new IDBFactory()
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => net.online })
  idbMod._reset()
  vault._reset()
  outbox._reset()
  store.resetStore()
})
afterEach(() => sync.stop())

describe('saving notification settings', () => {
  it('keeps keys this version does not know, inside quiet too', async () => {
    const hook = await open({ notification_settings: { digest: { day: 1 }, quiet: { enabled: true, days: [1, 2] } } })
    await act(() => hook.current.update({ smart: false }))
    expect(saved()).toMatchObject({ smart: false, digest: { day: 1 }, quiet: { enabled: true, days: [1, 2] } })
    await act(() => hook.current.update({ quiet: { from: '23:00' } }))
    expect(saved()).toMatchObject({ digest: { day: 1 }, quiet: { enabled: true, from: '23:00', to: '07:00', days: [1, 2] } })
  })
  it('two quick changes both survive, whichever request is answered first', async () => {
    const hook = await open({ notification_settings: {}, notification_prefs: { future: true } })
    net.delays = [40, 0, 20, 0]
    await act(() => {
      const { update, setCategory } = hook.current
      return Promise.all([update({ smart: false }), update({ evening: '21:00' }), setCategory('task', false), setCategory('job', false)])
    })
    expect(saved()).toMatchObject({ smart: false, evening: '21:00' })
    expect(net.row.notification_prefs).toMatchObject({ task: false, job: false, future: true })
  })
  it('keeps a change another device made that this one has not heard about', async () => {
    const hook = await open({ notification_settings: notificationSettings({}), notification_prefs: { bill: true } })
    write({
      notification_settings: { ...saved(), evening: '21:30', quiet: { ...saved().quiet, to: '06:00' } },
      notification_prefs: { bill: false },
    })
    await act(() => hook.current.update({ morning: '07:00', quiet: { enabled: true } }))
    await act(() => hook.current.setCategory('task', false))
    expect(saved()).toMatchObject({ morning: '07:00', evening: '21:30', quiet: { enabled: true, to: '06:00' } })
    expect(net.row.notification_prefs).toMatchObject({ bill: false, task: false })
  })
  it('never writes over settings that could not be loaded, and the next save works', async () => {
    const hook = await open({ notification_settings: { digest: 1 } })
    store.resetStore()
    net.fail = new AppError('Something broke')
    await expect(hook.current.update({ smart: false })).rejects.toThrow('Something broke')
    expect(saved()).toEqual({ digest: 1 })
    net.fail = null
    await act(() => hook.current.update({ smart: false }))
    expect(saved()).toMatchObject({ digest: 1, smart: false })
  })
})

describe('changes made offline', () => {
  const start = () => open({ notification_settings: notificationSettings({}), notification_prefs: { bill: true } })

  it('two of them both arrive, with nothing to sort out', async () => {
    const hook = await start()
    setOnline(false)
    await act(() => hook.current.update({ smart: false }))
    await act(() => hook.current.update({ evening: '21:00' }))
    expect(hook.current.settings).toMatchObject({ smart: false, evening: '21:00' })
    setOnline(true)
    await act(() => sync.syncNow())
    expect(sync.entries()).toEqual([])
    expect(saved()).toMatchObject({ smart: false, evening: '21:00' })
  })
  it('leave alone what another device changed meanwhile', async () => {
    const hook = await start()
    setOnline(false)
    await act(() => hook.current.update({ smart: false }))
    await act(() => hook.current.setCategory('task', false))
    write({ notification_settings: { ...saved(), evening: '21:30' }, notification_prefs: { bill: false } })
    setOnline(true)
    await act(() => sync.syncNow())
    expect(sync.entries()).toEqual([])
    expect(saved()).toMatchObject({ smart: false, evening: '21:30' })
    expect(net.row.notification_prefs).toMatchObject({ bill: false, task: false })
  })
  it('do not undo a newer change to the same setting: the person is asked, also after a later offline change', async () => {
    const hook = await start()
    setOnline(false)
    await act(() => hook.current.update({ evening: '21:00' }))
    write({ notification_settings: { ...saved(), evening: '22:00' } })
    setOnline(true)
    await act(() => store.refetch('user_settings')) // the newer row arrives, with the waiting change shown over it
    setOnline(false)
    await act(() => hook.current.update({ smart: false }))
    setOnline(true)
    await act(() => sync.syncNow())
    expect(saved()).toMatchObject({ evening: '22:00', smart: false })
    expect(sync.entries().map((o) => o.status)).toEqual(['conflict'])
    // Another change, now online, does not carry the undecided one along.
    await act(() => hook.current.update({ morning: '07:00' }))
    expect(saved()).toMatchObject({ evening: '22:00', morning: '07:00', smart: false })
  })
  it('stay in order when the server refuses the first one for a moment', async () => {
    const hook = await start()
    setOnline(false)
    await act(() => hook.current.update({ smart: false }))
    await act(() => hook.current.update({ smart: true }))
    setOnline(true)
    net.failOnce = Object.assign(new AppError('Service unavailable'), { cause: { status: 503 } })
    await act(() => sync.syncNow())
    expect(sync.entries()).toHaveLength(2) // the second did not overtake it
    await act(() => sync.syncNow())
    expect(sync.entries()).toEqual([])
    expect(saved().smart).toBe(true)
  })
  it('go out before a change made after reconnecting', async () => {
    const hook = await start()
    setOnline(false)
    await act(() => hook.current.update({ smart: false, evening: '21:00' }))
    setOnline(true) // the queue has not been sent yet
    await act(() => hook.current.update({ smart: true }))
    await act(() => sync.syncNow())
    await waitFor(() => expect(sync.entries()).toEqual([]))
    expect(saved()).toMatchObject({ smart: true, evening: '21:00' })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { countUnread, filterNotifications } from '@lifetrack/core/notifications'
import { createNotificationActions, targetOf, whenText } from '../src/features/notifications/actions'
import { setup } from './helpers'

const NOW = Date.parse('2026-12-23T06:30:00Z') // Wednesday noon in Kolkata
const HOUR = 3_600_000
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
afterEach(() => { vi.useRealTimers() })

async function world() {
  const { store, api, tables } = setup()
  const said: any[] = []
  const failures: string[] = []
  const actions = createNotificationActions({ api, store: store as any, when: (ms) => whenText(ms, 'Asia/Kolkata'), say: (t) => said.push(t), fail: (e) => failures.push((e as Error).message) })
  const add = async (o = {}) => (await store.insert('notifications', { kind: 'task', title: 'Pay rent', body: '', link: '/planner', ...o })) as any
  const row = (id: string) => store.peek('notifications').find((n) => n.id === id) as any
  const ids = (status: string) => filterNotifications(store.peek('notifications') as any[], { status }, Date.now()).map((n: any) => n.id)
  return { store, api: api as any, tables, said, failures, actions, add, row, ids }
}

describe('notification actions on the phone', () => {
  it('marks read and unread', async () => {
    const { actions, add, row, tables } = await world()
    const n = await add()
    expect(await actions.read(n)).toBe(true)
    expect(tables.notifications[0].read_at).toBeTruthy()
    expect(await actions.unread(row(n.id))).toBe(true)
    expect(tables.notifications[0].read_at).toBeNull()
  })
  it('dismisses into the history, and Undo brings it back', async () => {
    const { actions, add, ids, said } = await world()
    const n = await add()
    await actions.dismiss(n)
    expect([ids('inbox'), ids('dismissed')]).toEqual([[], [n.id]])
    expect(said[0]).toMatchObject({ title: 'Dismissed', description: 'Pay rent' })
    said[0].action.onPress()
    await vi.waitFor(() => expect(ids('inbox')).toEqual([n.id]))
  })
  it('snoozes: hidden and out of the count until it is due, then back and unread', async () => {
    const { actions, add, ids, row, said, store } = await world()
    const n = await add()
    await actions.read(n)
    await actions.snooze(row(n.id), NOW + HOUR)
    const unread = () => countUnread(store.peek('notifications') as any[], Date.now())
    expect([ids('inbox'), ids('snoozed'), unread()]).toEqual([[], [n.id], 0])
    expect(said[0].title).toBe('Snoozed until Today, 1:00 PM')
    vi.setSystemTime(NOW + HOUR)
    expect([ids('inbox'), ids('snoozed'), unread()]).toEqual([[n.id], [], 1])
  })
  it('brings a snoozed one back early, by Restore and by Undo', async () => {
    const { actions, add, ids, row, said } = await world()
    const n = await add()
    await actions.snooze(n, NOW + HOUR)
    await actions.restore(row(n.id))
    expect(ids('inbox')).toEqual([n.id])
    await actions.snooze(row(n.id), NOW + HOUR)
    said[1].action.onPress()
    await vi.waitFor(() => expect(ids('inbox')).toEqual([n.id]))
  })
  it('refuses a snooze into the past and writes nothing', async () => {
    const { actions, add, failures, tables } = await world()
    expect(await actions.snooze(await add(), NOW - 1)).toBe(false)
    expect(failures).toEqual(['Pick a time in the future'])
    expect(tables.notifications[0].snoozed_until).toBeNull()
  })
  it('all at once: mark read, dismiss with undo, delete', async () => {
    const { actions, add, ids, store, said, tables } = await world()
    const [a, b] = [await add(), await add()]
    await actions.readAll()
    expect(countUnread(store.peek('notifications') as any[], NOW)).toBe(0)
    await actions.dismissAll([a, b])
    expect(ids('dismissed')).toHaveLength(2)
    said[0].action.onPress()
    await vi.waitFor(() => expect(ids('inbox')).toHaveLength(2))
    await actions.remove([a])
    expect(tables.notifications.map((n) => n.id)).toEqual([b.id])
  })
  it.each([
    ['read', 'markNotificationRead', {}], ['unread', 'markNotificationUnread', { read_at: '2026-12-23T01:00:00Z' }], ['dismiss', 'dismissNotification', {}],
    ['restore', 'restoreNotification', { dismissed_at: '2026-12-23T01:00:00Z' }], ['snooze', 'snoozeNotification', { read_at: '2026-12-23T01:00:00Z' }],
  ] as const)('a failed %s shows at once, is put back, and says why', async (action, call, start) => {
    const { actions, api, add, row, said, failures } = await world()
    const n = await add(start)
    const before = { ...row(n.id) }
    let reject!: (e: Error) => void
    api[call] = () => new Promise((_, r) => { reject = r })
    const done = (actions as any)[action](n, NOW + HOUR)
    expect(row(n.id)).not.toEqual(before)
    reject(new Error('No connection'))
    expect(await done).toBe(false)
    expect(row(n.id)).toEqual(before)
    expect([failures, said]).toEqual([['No connection'], []])
  })
  it('does not bring back a row that was deleted elsewhere while the save was failing', async () => {
    const { actions, api, add, row, store } = await world()
    const n = await add()
    api.dismissNotification = async () => { await store.remove('notifications', n.id); throw new Error('not found') }
    await actions.dismiss(n)
    expect(row(n.id)).toBeUndefined()
  })
  it('a failed bulk action is said and offers no Undo', async () => {
    const { actions, api, add, said, failures } = await world()
    for (const k of ['markAllRead', 'dismissNotifications', 'deleteNotifications']) api[k] = async () => { throw new Error('No connection') }
    const n = await add()
    expect([await actions.readAll(), await actions.dismissAll([n]), await actions.remove([n])]).toEqual([false, false, false])
    expect([failures.length, said]).toEqual([3, []])
  })
})

describe('where a notification leads', () => {
  it('opens the phone screen of its link, and nothing for a link to the notifications themselves', () => {
    expect(targetOf({ link: '/planner' })).toBe('/planner')
    expect(targetOf({ link: '/calendar?view=day&date=2026-12-24' })).toBe('/module/calendar?date=2026-12-24')
    expect(targetOf({ link: '/jobs?app=3f2a9c14-7d5e-4b1a-9c3d-0a1b2c3d4e5f' })).toBe('/module/jobs?open=application:3f2a9c14-7d5e-4b1a-9c3d-0a1b2c3d4e5f')
    expect([targetOf({ link: '' }), targetOf({ link: null }), targetOf({ link: '/notifications' })]).toEqual([null, null, null])
  })
  it('says a time in the chosen clock', () => {
    expect(whenText(NOW + 24 * HOUR, 'Asia/Kolkata', NOW)).toBe('Tomorrow, 12:00 PM')
    expect(whenText(NOW + 3 * HOUR, 'Asia/Kolkata', NOW, false)).toBe('Today, 15:00')
  })
})

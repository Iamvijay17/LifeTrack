import { describe, expect, it, vi } from 'vitest'
import { createRestNotifier, REST_NOTIFICATION } from '../src/features/fitness/restNotifier'
import { presentationFor } from '../src/features/notifications/timerNotifier'
import { webLinkToRoute } from '../src/lib/deepLinks'

const NOW = 1_700_000_000_000
const rest = (seconds: number, left = seconds) => ({ seconds, endsAt: NOW + left * 1000 })
const make = (canNotify = true) => {
  const m = new Map<string, string>()
  const live = new Map<string, number>()
  let n = 0
  const schedule = vi.fn(async (_c: unknown, seconds: number) => { const id = `n${++n}`; live.set(id, seconds); return id })
  const { sync } = createRestNotifier({
    schedule, cancel: async (id) => { live.delete(id) }, canNotify: async () => canNotify, now: () => NOW,
    storage: { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v) }, removeItem: async (k) => { m.delete(k) } },
  })
  return { sync, live, schedule, m }
}

describe('rest notification', () => {
  it('schedules the end of the rest, and skipping cancels it', async () => {
    const { sync, live, m } = make()
    await sync(rest(90))
    expect([...live.values()]).toEqual([90])
    await sync(null)
    expect(live.size).toBe(0)
    expect(m.size).toBe(0)
  })
  it('quick taps on +15 s leave exactly one, for the last end time', async () => {
    const { sync, live } = make()
    sync(rest(90)); sync(rest(105)); sync(rest(120)); await sync(rest(135))
    expect([...live.values()]).toEqual([135])
  })
  it('without permission, or when already over, nothing is scheduled', async () => {
    const denied = make(false); await denied.sync(rest(90)); expect(denied.schedule).not.toHaveBeenCalled()
    const over = make(); await over.sync(rest(90, -1)); expect(over.schedule).not.toHaveBeenCalled()
  })
  it('a failure does not block the next rest', async () => {
    const { sync, live, schedule } = make()
    schedule.mockRejectedValueOnce(new Error('no'))
    await sync(rest(60)); await sync(rest(90))
    expect([...live.values()]).toEqual([90])
  })
  it('opens Gym & Fitness when tapped', () => expect(webLinkToRoute(REST_NOTIFICATION.data.link)).toBe('/module/fitness'))
  it('is silent while the app is open, shows in the background', () => {
    expect(presentationFor(REST_NOTIFICATION.data, 'active').shouldShowBanner).toBe(false)
    expect(presentationFor(REST_NOTIFICATION.data, 'background').shouldShowBanner).toBe(true)
  })
})

// The settings that share one JSON column (quick-log reminders, calendar, workout plan, saved reports, look...): saving one of them must not undo another,
// whether the other change came from this device or another one. Real store, real offline queue, a small server another device can also write to.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { defaultQuickLog } from '@lifetrack/core/quickLog'
import { planSave } from '@lifetrack/core/setupCompletion'

vi.mock('@/services/db', () => import('./settingsServer'))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

import { net, resetNet, write } from './settingsServer'
import * as store from '@/hooks/store'
import * as sync from '@/sync'
import * as idbMod from '@/sync/idb'
import * as vault from '@/sync/vault'
import * as outbox from '@/sync/outbox'
import { useSettings } from '@/hooks/useSettings'
import { useSavedReports } from '@/hooks/useSavedReports'
import { useCalendarPrefs } from '@/features/calendar/calendarPrefs'
import { QuickLogSettings } from '@/features/notifications/QuickLogSettings'
import { RemindersTab } from '@/features/health/RemindersTab'
import { applySetupOps } from '@/features/smart/actions'

const water = { ...defaultQuickLog('water', 'wtr001'), question: 'Water?' }
const mood = { ...defaultQuickLog('mood', 'mood01'), question: 'Mood?' }
const ids = () => net.row.habit_prefs.quick_logs.map((i) => i.id)
const setOnline = (v) => (net.online = v)

const start = async (row) => {
  write(row)
  await sync.start('u1')
  await sync.syncNow()
}
const open = async (row, hook = useSettings) => {
  await start(row)
  const { result } = renderHook(() => ({ ready: !!useSettings().row, api: hook() }))
  await waitFor(() => expect(result.current.ready).toBe(true))
  return { get now() { return result.current.api } } // prettier-ignore
}

beforeEach(() => {
  resetNet()
  localStorage.clear()
  globalThis.indexedDB = new IDBFactory()
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => net.online })
  idbMod._reset()
  vault._reset()
  outbox._reset()
  store.resetStore()
})
afterEach(async () => {
  cleanup()
  await sync.stop()
})

describe('quick-log reminders', () => {
  it('switching one on keeps the reminder, and the other settings, another device saved meanwhile', async () => {
    await start({ habit_prefs: { quick_logs: [water] } })
    render(<QuickLogSettings />)
    const toggle = await screen.findByRole('switch', { name: 'Water? on' })
    write({ habit_prefs: { sleep_goal_minutes: 450, quick_logs: [{ ...water, question: 'Drink?' }, mood] } })
    await userEvent.click(toggle)
    await waitFor(() => expect(net.row.habit_prefs.quick_logs[0]).toMatchObject({ on: true, question: 'Drink?' }))
    expect(ids()).toEqual(['wtr001', 'mood01'])
    expect(net.row.habit_prefs.sleep_goal_minutes).toBe(450)
  })
  it('one deleted on another device stays deleted, and deleting here leaves the rest', async () => {
    const s = await open({ habit_prefs: { quick_logs: [water, mood] } })
    write({ habit_prefs: { quick_logs: [mood] } })
    const sleep = defaultQuickLog('sleep', 'slp001')
    await act(() => s.now.save({ habit_prefs: { quick_logs: [water, mood, sleep] } }))
    expect(ids()).toEqual(['mood01', 'slp001'])
    write({ habit_prefs: { quick_logs: [mood, sleep, { ...water, id: 'wtr002' }] } })
    await act(() => s.now.save({ habit_prefs: { quick_logs: [sleep] } }))
    expect(ids()).toEqual(['slp001', 'wtr002'])
  })
  it('one added before the settings have loaded joins the list in the account', async () => {
    await start({ habit_prefs: { sleep_goal_minutes: 450, quick_logs: [water] } })
    const { result } = renderHook(() => useSettings())
    expect(result.current.row).toBeNull()
    await act(() => result.current.save({ habit_prefs: { ...result.current.settings.habit_prefs, quick_logs: [mood] } }))
    expect(ids()).toEqual(['wtr001', 'mood01'])
    expect(net.row.habit_prefs.sleep_goal_minutes).toBe(450)
  })
  it('is refused when the settings cannot be read, instead of replacing them', async () => {
    await start({ habit_prefs: { quick_logs: [water] } })
    net.fail = new Error('Something broke')
    const { result } = renderHook(() => useSettings())
    await act(() => expect(result.current.save({ habit_prefs: { quick_logs: [mood] } })).rejects.toThrow())
    expect(ids()).toEqual(['wtr001'])
    expect(sync.entries()).toEqual([])
  })
  it('changed offline, both devices keep theirs; the same reminder changed on both is asked about', async () => {
    const s = await open({ habit_prefs: { quick_logs: [water] } })
    setOnline(false)
    await act(() => s.now.save({ habit_prefs: { quick_logs: [{ ...water, on: true }] } }))
    write({ habit_prefs: { quick_logs: [water, mood], sleep_goal_minutes: 450 } })
    setOnline(true)
    await act(() => sync.syncNow())
    expect(sync.entries()).toEqual([])
    expect(ids()).toEqual(['wtr001', 'mood01'])
    expect(net.row.habit_prefs).toMatchObject({ sleep_goal_minutes: 450, quick_logs: [{ on: true }, {}] })

    setOnline(false)
    await act(() =>
      s.now.save({ habit_prefs: { ...s.now.settings.habit_prefs, quick_logs: [{ ...water, on: true, question: 'Mine?' }, mood] } }),
    )
    write({ habit_prefs: { quick_logs: [{ ...water, question: 'Theirs?' }, mood] } })
    setOnline(true)
    await act(() => sync.syncNow())
    expect(sync.entries().map((o) => o.status)).toEqual(['conflict'])
    expect(net.row.habit_prefs.quick_logs[0].question).toBe('Theirs?')
  })
})

describe('the other settings kept as JSON', () => {
  it('health reminders: a change here keeps what another device set in the same form', async () => {
    await start({ habit_prefs: {} })
    render(<RemindersTab />, { wrapper: MemoryRouter })
    await waitFor(() => expect(store.isReady('user_settings')).toBe(true))
    await userEvent.click(screen.getByRole('switch', { name: 'Morning sleep log reminder' }))
    // Arrives while the form still holds an unsaved change.
    write({ habit_prefs: { sleep_goal_minutes: 450, health_reminders: { bedtime: { on: true, time: '23:15' } } } })
    await act(() => store.refetch('user_settings'))
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(net.row.habit_prefs.health_reminders.morning?.on).toBe(true))
    expect(net.row.habit_prefs).toMatchObject({ sleep_goal_minutes: 450, health_reminders: { bedtime: { on: true, time: '23:15' } } })
  })
  it('the missing-details form keeps the rest of the account', async () => {
    const s = await open({ habit_prefs: { quick_logs: [water] } })
    const seen = s.now.settings
    write({ habit_prefs: { quick_logs: [water, mood] } })
    await act(() => applySetupOps(planSave('routine', { wake: '06:30' }, { settings: seen, today: '2026-12-24' }), seen))
    expect(net.row.habit_prefs.routine).toEqual({ wake: '06:30' })
    expect(ids()).toEqual(['wtr001', 'mood01'])
  })
  it('calendar settings', async () => {
    const s = await open({ calendar_prefs: { show_weekends: true } }, useCalendarPrefs)
    write({ calendar_prefs: { show_weekends: true, recovery_capacity_hours: 5 } })
    await act(() => s.now.update({ show_weekends: false, week_starts_on: 0 }))
    expect(net.row).toMatchObject({ week_starts_on: 0, calendar_prefs: { show_weekends: false, recovery_capacity_hours: 5 } })
  })
  it('workout plan and focus breaks', async () => {
    const s = await open({ workout_plan: { 1: 'push' }, focus_prefs: { short_break: 5, long_break: 15, long_every: 4 } })
    write({ workout_plan: { 1: 'push', 3: 'legs' }, focus_prefs: { short_break: 5, long_break: 20, long_every: 4 } })
    await act(() => s.now.save({ workout_plan: { ...s.now.settings.workout_plan, 2: 'pull' } }))
    expect(net.row.workout_plan).toEqual({ 1: 'push', 2: 'pull', 3: 'legs' })
    write({ focus_prefs: { short_break: 5, long_break: 25, long_every: 4 } })
    await act(() => s.now.save({ focus_prefs: { ...s.now.settings.focus_prefs, short_break: 10 } }))
    expect(net.row.focus_prefs).toEqual({ short_break: 10, long_break: 25, long_every: 4 })
  })
  it('saved reports', async () => {
    const report = (id) => ({ id, name: id, kind: 'month', tab: 'overview' })
    const s = await open({ report_prefs: { saved: [report('a')] } }, useSavedReports)
    write({ report_prefs: { saved: [report('a'), report('b')] } })
    await act(() => s.now.add({ name: 'c', kind: 'week', tab: 'fitness' }))
    expect(net.row.report_prefs.saved.map((r) => r.name)).toEqual(['a', 'b', 'c'])
  })
  it('a change that is still waiting stays on screen when something else in the row is confirmed', async () => {
    const s = await open({ workout_plan: {} })
    setOnline(false)
    await act(() => s.now.save({ workout_plan: { 1: 'push' } }))
    act(() => store.patch('user_settings', [write({ banner_state: { v: 1 } })]))
    expect(s.now.settings).toMatchObject({ banner_state: { v: 1 }, workout_plan: { 1: 'push' } })
  })
  it('a change shows at once, two quick ones both survive, and a refused one is taken back', async () => {
    const s = await open({ workout_plan: {} })
    net.delays = [40, 0]
    let both
    act(() => {
      both = Promise.all([s.now.save({ workout_plan: { 1: 'push' } }), s.now.save({ workout_plan: { 2: 'pull' } })])
    })
    expect(s.now.settings.workout_plan).toEqual({ 1: 'push', 2: 'pull' })
    await act(() => both)
    expect(net.row.workout_plan).toEqual({ 1: 'push', 2: 'pull' })
    net.fail = new Error('Refused')
    await act(() => expect(s.now.save({ workout_plan: { 1: 'push', 2: 'rest' } })).rejects.toThrow())
    expect(s.now.settings.workout_plan).toEqual({ 1: 'push', 2: 'pull' })
  })
})

// These two keep a copy of their own, read when the module loads: each test starts them again, as a page load does.
describe('look and onboarding progress', () => {
  const load = async () => {
    vi.resetModules()
    const [a, o, sy, react] = await Promise.all([
      import('@/hooks/useAppearance'),
      import('@/hooks/useOnboarding'),
      import('@/sync'),
      import('@testing-library/react'),
    ])
    await sy.start('u1')
    const { result, unmount } = react.renderHook(
      () => (a.useAppearanceSync(), o.useOnboardingSync(), { look: a.useAppearance(), guide: o.useOnboarding() }),
    )
    const settle = (ms = 700) => react.act(() => new Promise((r) => setTimeout(r, ms)))
    return { a, o, sy, get now() { return result.current }, unmount, settle, act: react.act } // prettier-ignore
  }

  it('look: keeps what another device chose, and a second change made while the first is on its way', async () => {
    write({ appearance_prefs: { accent: 'violet' }, onboarding_state: { status: 'done', at: 1 } })
    const p = await load()
    await p.settle(50)
    write({ appearance_prefs: { accent: 'blue' } })
    net.delays = [400]
    p.act(() => p.a.setAppearance({ density: 'compact' }))
    await p.settle(600) // the first is being saved
    p.act(() => p.a.setAppearance({ font_size: 'large' }))
    await p.settle(1300)
    expect(net.row.appearance_prefs).toMatchObject({ accent: 'blue', density: 'compact', font_size: 'large' })
    expect(p.now.look).toMatchObject({ accent: 'blue', density: 'compact', font_size: 'large' })
    p.unmount()
    await p.sy.stop()
  })
  it('look: a choice made offline is still there after a reload, and reaches the account', async () => {
    write({ appearance_prefs: { accent: 'violet' }, onboarding_state: { status: 'done', at: 1 } })
    const p = await load()
    await p.settle(50)
    setOnline(false)
    p.act(() => p.a.setAppearance({ accent: 'rose' }))
    await p.settle()
    p.unmount()
    await p.sy.stop()
    setOnline(true)
    const q = await load()
    await q.settle(300)
    await q.act(() => q.sy.syncNow())
    expect(q.now.look.accent).toBe('rose')
    expect(net.row.appearance_prefs.accent).toBe('rose')
    q.unmount()
    await q.sy.stop()
  })
  it('look: a choice made just before the page is closed is there on the next visit, and reaches the account then', async () => {
    write({ appearance_prefs: { accent: 'violet' }, onboarding_state: { status: 'done', at: 1 } })
    const p = await load()
    await p.settle(50)
    p.act(() => p.a.setAppearance({ accent: 'rose' }))
    await p.settle() // this one has been sent
    const planned = vi.spyOn(globalThis, 'setTimeout')
    p.act(() => p.a.setAppearance({ density: 'compact' }))
    for (const r of planned.mock.results) clearTimeout(r.value) // closed within the half second: what the page still had planned goes with it
    planned.mockRestore()
    p.unmount()
    await p.sy.stop()
    write({ appearance_prefs: { ...net.row.appearance_prefs, font_size: 'large' } }) // and another device changes something else meanwhile

    const q = await load()
    await q.settle(200)
    expect(q.now.look).toMatchObject({ accent: 'rose', density: 'compact', font_size: 'large' })
    await q.settle()
    expect(net.row.appearance_prefs).toMatchObject({ accent: 'rose', density: 'compact', font_size: 'large' })
    q.unmount()
    await q.sy.stop()

    // It has arrived: from now on the account decides again.
    write({ appearance_prefs: { ...net.row.appearance_prefs, density: 'comfortable' } })
    const r = await load()
    await r.settle()
    expect(r.now.look.density).toBe('comfortable')
    expect(net.row.appearance_prefs.density).toBe('comfortable')
    r.unmount()
    await r.sy.stop()
  })
  it('look: a 24-hour clock chosen in the calendar, when it had one of its own, is the clock of the whole app', async () => {
    write({ calendar_prefs: { time_format: '24h' }, appearance_prefs: {}, onboarding_state: { status: 'done', at: 1 } })
    const p = await load()
    const { fmtTimeOfDay } = await import('@/lib/dates')
    await p.settle()
    expect([p.now.look.time_format, fmtTimeOfDay('19:00')]).toEqual(['24h', '19:00'])
    expect(net.row.appearance_prefs).toEqual({}) // nothing is written for it
    p.act(() => p.a.setAppearance({ time_format: '12h' }))
    await p.settle()
    expect([p.now.look.time_format, fmtTimeOfDay('19:00'), net.row.appearance_prefs.time_format]).toEqual(['12h', '7:00 PM', '12h'])
    p.unmount()
    await p.sy.stop()
  })
  it('onboarding: a tour finished on another device stays finished', async () => {
    write({ appearance_prefs: { accent: 'violet' }, onboarding_state: { status: 'done', at: 1, tours: {} } })
    const p = await load()
    await p.settle(50)
    write({ onboarding_state: { status: 'done', at: 2, tours: { planner: 'done' } } })
    p.act(() => p.o.updateOnboarding({ tours: { dashboard: 'done' } }))
    await p.settle()
    expect(net.row.onboarding_state.tours).toEqual({ planner: 'done', dashboard: 'done' })
    expect(p.now.guide.tours).toEqual({ planner: 'done', dashboard: 'done' })
    p.unmount()
    await p.sy.stop()
  })
})

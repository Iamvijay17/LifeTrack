import { act, cleanup, render } from '@testing-library/react-native'
import { Platform } from 'react-native'
import { renderToday, rowsThatFit } from '../src/features/widget/TodayWidget'
import { SETTLE_MS, WidgetSync } from '../src/features/widget/WidgetSync'
import { queryClient } from '../src/data/client'
import type { WidgetState } from '../src/features/widget/widgetService'

// The widget's picture (what is written on it and what each part does when tapped) and the component that keeps it in step with the open app.
const mockWidget = { refresh: jest.fn(async () => {}), hide: jest.fn(async () => {}) }
jest.mock('../src/features/widget/index', () => ({ get widget() { return mockWidget } }))
jest.mock('../src/lib/supabase', () => ({ db: { list: async () => [] }, supabase: null, authService: null }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => (globalThis as any).__auth }))
jest.mock('../src/features/security/SecurityProvider', () => ({ useSecurity: () => (globalThis as any).__sec }))
const { buildWidgetTree } = require('react-native-android-widget/lib/commonjs/api/build-widget-tree')

const info = { width: 320, height: 300, screenInfo: { fontScale: 1 } as any }
const ready = (over: object = {}, note: any = null): WidgetState => ({
  kind: 'ready', note, claim: 'draw-1',
  snapshot: {
    today: '2026-12-23', tz: 'Asia/Kolkata', theme: 'system', done: 1, total: 3, waterMl: 1250, waterGoalMl: 2500, score: 72, streak: 12,
    items: [
      { id: 't1', kind: 'task', title: 'Pay rent', time: '09:00', done: false }, { id: 'h1', kind: 'habit', title: 'Read', time: null, done: false }, { id: 't2', kind: 'task', title: 'Call mum', time: null, done: true },
    ],
    ...over,
  },
})
type Node = { type: string; props: any; children?: Node[] }
const all = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(all)]
const draw = (s: WidgetState, i = info, scheme: 'light' | 'dark' = 'light') => all(buildWidgetTree(renderToday(s, i)[scheme]))
const texts = (nodes: Node[]) => nodes.map((n) => n.props.text).filter(Boolean)
const byLabel = (nodes: Node[], label: string) => nodes.find((n) => n.props.accessibilityLabel === label)!.props

describe('TodayWidget', () => {
  it('shows the day, the score, the streak, the water and the list', () => {
    expect(texts(draw(ready()))).toEqual(['Today', '1 of 3 done', '72', 'Life Score, 7d', '12', 'Day streak', 'Water 1,250 ml of 2,500 ml', '+250 ml', 'Pay rent', '09:00', 'Read', 'Call mum'])
  })
  it('the circle ticks (or un-ticks), the text opens the matching screen', () => {
    const n = draw(ready())
    expect(byLabel(n, 'Complete Pay rent')).toMatchObject({ clickAction: 'TOGGLE', clickActionData: { kind: 'task', id: 't1', done: true, date: '2026-12-23' } })
    expect(byLabel(n, 'Mark not done Call mum')).toMatchObject({ clickActionData: { id: 't2', done: false } })
    expect(byLabel(n, 'Add 250 ml of water')).toMatchObject({ clickAction: 'ADD_WATER', clickActionData: { claim: 'draw-1' } })
    expect(byLabel(n, 'Pay rent, task').clickActionData.uri).toBe('lifetrack://planner')
    expect(byLabel(n, 'Read, habit').clickActionData.uri).toBe('lifetrack://habits')
    expect(byLabel(n, 'Water today 1,250 ml of 2,500 ml').clickActionData.uri).toBe('lifetrack://module/nutrition')
  })
  it('every tick target is at least 40 dp', () => {
    for (const n of draw(ready()).filter((x) => x.props.clickAction === 'TOGGLE')) { expect(n.props.width).toBeGreaterThanOrEqual(40); expect(n.props.height).toBeGreaterThanOrEqual(40) }
  })
  it('a small widget drops rows, not the header or the water, and says how many are left', () => {
    expect(rowsThatFit({ width: 320, height: 172, fontScale: 1 })).toBe(1)
    expect(texts(draw(ready(), { ...info, height: 172 }))).toContain('2 more in LifeTrack')
    const tiny = texts(draw(ready(), { ...info, height: 140 }))
    expect(tiny).toContain('+250 ml'); expect(tiny).not.toContain('Pay rent')
    expect(rowsThatFit({ width: 320, height: 300, fontScale: 1.5 })).toBeLessThan(rowsThatFit({ width: 320, height: 300, fontScale: 1 }))
  })
  it('an empty day, no score, no water goal', () => {
    const t = texts(draw(ready({ items: [], total: 0, done: 0, score: null, streak: 0, waterMl: 0, waterGoalMl: 0 })))
    expect(t).toEqual(expect.arrayContaining(['Nothing planned', '–', 'Water 0 ml', 'Add a task or a habit in LifeTrack.']))
  })
  it('says when it is offline or when a tap was not saved', () => {
    expect(texts(draw(ready({}, 'offline')))).toContain('Offline. Showing the last update.')
    expect(texts(draw(ready({}, 'offline-not-saved')))).toContain('Offline. That was not saved.')
  })
  it.each(['locked', 'signed-out', 'unavailable', 'loading'] as const)('%s: a message that opens the app, and no button that writes', (kind) => {
    const n = draw({ kind })
    expect(n.map((x) => x.props.clickAction).filter(Boolean)).toEqual(['OPEN_APP'])
    expect(texts(n)).toHaveLength(2)
  })
  it("light and dark follow the phone, unless the account's theme says otherwise", () => {
    const bg = (s: WidgetState, scheme: 'light' | 'dark') => draw(s, info, scheme)[0].props.backgroundColor
    expect([bg(ready(), 'light'), bg(ready(), 'dark')]).toEqual(['#ffffff', '#111114'])
    expect(bg(ready({ theme: 'dark' }), 'light')).toBe('#111114')
  })
})

describe('WidgetSync', () => {
  const g = globalThis as any
  const os = Platform.OS
  const show = () => render(<WidgetSync />)
  beforeEach(() => {
    jest.useFakeTimers(); jest.clearAllMocks(); queryClient.clear()
    Platform.OS = 'android'
    g.__auth = { session: { user: { id: 'u1' } }, loading: false }
    g.__sec = { status: 'ready', enabled: false, locked: false }
  })
  afterEach(async () => { await cleanup(); jest.useRealTimers(); Platform.OS = os })
  const settle = () => act(async () => { jest.advanceTimersByTime(SETTLE_MS + 10) })

  it('redraws once after the app is opened and once per burst of changes, using the rows the app has', async () => {
    await show(); await settle()
    expect(mockWidget.refresh).toHaveBeenCalledTimes(1)
    await act(async () => { queryClient.setQueryData(['table', 'tasks'], [{ id: 'a' }]); queryClient.setQueryData(['table', 'habit_logs'], []) })
    await settle()
    expect(mockWidget.refresh).toHaveBeenCalledTimes(2)
    const { peek } = (mockWidget.refresh.mock.calls as any)[1][0]
    expect(peek('tasks')).toEqual([{ id: 'a' }])
    expect(peek('habits')).toBeUndefined()
  })
  it('ignores tables the widget does not show', async () => {
    await show(); await settle()
    await act(async () => { queryClient.setQueryData(['table', 'transactions'], []) }); await settle()
    expect(mockWidget.refresh).toHaveBeenCalledTimes(1)
  })
  it('signed out: blank', async () => {
    g.__auth = { session: null, loading: false }; g.__sec = { status: 'idle', enabled: false, locked: false }
    await show(); await settle()
    expect(mockWidget.hide.mock.calls).toEqual([['signed-out']]); expect(mockWidget.refresh).not.toHaveBeenCalled()
  })
  it('an app or module lock switched on while the app is open: blank at once', async () => {
    const r = await show(); await settle()
    g.__sec = { status: 'ready', enabled: true, locked: false }
    await r.rerender(<WidgetSync />)
    expect(mockWidget.hide.mock.calls).toEqual([['locked']])
    await act(async () => { queryClient.setQueryData(['table', 'tasks'], []) }); await settle()
    expect(mockWidget.refresh).toHaveBeenCalledTimes(1) // only the one from before
  })
  it('does nothing until the lock state is known, and nothing on an iPhone', async () => {
    g.__sec = { status: 'loading', enabled: false, locked: false }
    await show(); await settle(); await cleanup()
    Platform.OS = 'ios'; g.__sec = { status: 'ready', enabled: false, locked: false }
    await show(); await settle()
    expect(mockWidget.refresh).not.toHaveBeenCalled(); expect(mockWidget.hide).not.toHaveBeenCalled()
  })
})

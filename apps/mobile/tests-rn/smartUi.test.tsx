import { AppState } from 'react-native'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { queryClient } from '../src/data/client'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { BannerCard, BannerCarousel, BannerSlot } from '../src/features/smart/BannerSlot'
import { SmartUiHost } from '../src/features/smart/SmartUiHost'
import { SetupChecklist } from '../src/features/smart/SetupChecklist'
import { BannerPreferencesCard } from '../src/features/smart/BannerPreferencesCard'
import { SmartToastHost, resetSmartToasts, showSmartToast } from '../src/features/smart/SmartToast'
import { bannerStore, clearLocalBanners, openSmartModal, publishFeed, pushLocalBanner, useLocalBanners, startBannerStore, stopBannerStore, closeSmartModal, bannerActions, ACCOUNT_WAIT_MS } from '../src/features/smart/state'
import { normalizeBanner } from '@lifetrack/core/banners'
import { addDays, todayStr } from '@lifetrack/utils'
import type { Banner } from '../src/features/smart/types'

// The smart banners on the phone: the banner and carousel, the slot that shows what the engine chose, and the whole missing-information flow through the
// real data path (banner -> sheet with only the missing fields -> validation -> save -> banner gone).
let mockTables: Record<string, any[]> = {}
let mockSlow: Record<string, Promise<unknown>> = {} // a table whose read is held back
let mockBroken: string[] = [] // tables whose read fails
const mockRouter = { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true }

jest.mock('../src/lib/supabase', () => ({
  db: {
    list: async (t: string) => {
      await mockSlow[t]
      if (mockBroken.includes(t)) throw Object.assign(new Error('no'), { code: '42501' })
      return mockTables[t] ?? []
    },
    rpc: async () => null,
    insert: async (t: string, rows: any[]) => { const out = rows.map((r, i) => ({ id: `${t}-${Date.now()}-${i}`, ...r })); mockTables[t] = [...(mockTables[t] ?? []), ...out]; return out },
    update: async () => [],
    upsert: async (t: string, rows: any[]) => {
      const out = rows.map((r) => { const cur = (mockTables[t] ?? [])[0]; return { id: cur?.id ?? `${t}-1`, user_id: 'u', ...(cur ?? {}), ...r } })
      mockTables[t] = out
      return out
    },
    remove: async () => {}, removeMany: async () => {},
  },
  supabase: null,
  authService: { updateDisplayName: jest.fn(async () => {}) },
}))
const mockPath = { value: '/' }
const mockOpenTab = { value: false } // the slot's tab is the one that is open
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter, usePathname: () => mockPath.value, useSegments: () => [], useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => () => void) => { const open = mockOpenTab.value; jest.requireActual('react').useEffect(() => (open ? effect() : undefined), [effect, open]) },
}))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '2.9.18' } } }))
// An account that is a few days old, so setup banners may speak.
const mockUser = { id: 'u', created_at: new Date(Date.now() - 5 * 86_400_000).toISOString(), user_metadata: { display_name: 'Ann' } }
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: mockUser }, loading: false, email: 'ann@example.com', displayName: 'Ann' }) }))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrap = (ui: React.ReactNode) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </ThemeProvider>
  </SafeAreaProvider>
)
const b = (o: Record<string, unknown> = {}) => normalizeBanner({ key: 'k1', kind: 'promo', severity: 'info', title: 'Hello there', body: 'Some body', icon: 'info', primary: null, secondary: null, ...o }) as Banner

beforeEach(async () => {
  mockPath.value = '/'
  mockOpenTab.value = false
  mockTables = {}
  mockSlow = {}
  mockBroken = []
  await AsyncStorage.clear() // the phone's own copy of the banner state would otherwise carry over between tests
  mockRouter.push.mockClear()
  clearLocalBanners()
  resetSmartToasts()
  closeSmartModal()
  publishFeed({ visible: [], hidden: [] })
  await startBannerStore('u')
})
afterEach(async () => {
  await cleanup()
  stopBannerStore()
  queryClient.clear()
})
afterAll(() => new Promise((done) => setTimeout(done, 600)))

describe('BannerCard', () => {
  it('shows the title, text and both buttons, and reports what was pressed', async () => {
    const onAction = jest.fn(); const onDismiss = jest.fn()
    const banner = b({ primary: { label: 'Do it', action: { type: 'route', to: '/goals' } }, secondary: { label: 'Later', action: { type: 'dismiss' } } })
    await render(wrap(<BannerCard banner={banner} onAction={onAction} onDismiss={onDismiss} />))
    expect(screen.getByText('Hello there')).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Do it'))
    expect(onAction).toHaveBeenCalledWith({ type: 'route', to: '/goals' }, banner)
    await fireEvent.press(screen.getByLabelText('Later'))
    await fireEvent.press(screen.getByLabelText('Dismiss: Hello there'))
    expect(onDismiss).toHaveBeenCalledWith(banner)
  })
  it('has no dismiss button when the banner cannot be dismissed', async () => {
    await render(wrap(<BannerCard banner={b({ dismissible: false })} onAction={() => {}} onDismiss={() => {}} />))
    expect(screen.queryByLabelText('Dismiss: Hello there')).toBeNull()
  })
})

describe('BannerCarousel', () => {
  const three = [b({ key: 'a', title: 'First' }), b({ key: 'b', title: 'Second' }), b({ key: 'c', title: 'Third' })]
  it('shows one at a time and moves with the dots', async () => {
    await render(wrap(<BannerCarousel banners={three} onAction={() => {}} onDismiss={() => {}} />))
    expect(screen.getByText('First')).toBeTruthy()
    expect(screen.queryByText('Second')).toBeNull()
    await fireEvent.press(screen.getByLabelText('Show announcement 3 of 3'))
    expect(screen.getByText('Third')).toBeTruthy()
  })
  it('has no dots for a single banner', async () => {
    await render(wrap(<BannerCarousel banners={[three[0]]} onAction={() => {}} onDismiss={() => {}} />))
    expect(screen.queryByLabelText(/Show announcement/)).toBeNull()
  })
})

describe('BannerSlot', () => {
  const news = () => b({ source: 'announcement' })
  const choose = (...visible: Banner[]) => act(async () => publishFeed({ visible, hidden: [] }))
  const shown = () => screen.queryByTestId('banner-slot') !== null
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)) })

  it('does not push down a tab that is in use: the banner is there when the person comes back to it', async () => {
    const listen = jest.mocked(AppState.addEventListener)
    mockOpenTab.value = true
    await render(wrap(<BannerSlot />))
    const appIs = (state: 'active' | 'background') => act(async () => listen.mock.calls.at(-1)![1](state))
    await settle()
    await choose(news())
    expect(shown()).toBe(false)
    await appIs('background')
    expect(shown()).toBe(true)
    await appIs('active')
    await settle()
    expect(shown()).toBe(true) // it stays
    await choose()
    await choose(news())
    expect(shown()).toBe(false) // and the next one waits again, until another tab is open
    mockOpenTab.value = false
    await screen.rerender(wrap(<BannerSlot />))
    expect(shown()).toBe(true)
  })
  it('a tab that is just opening has its banner from the start; a critical notice does not wait', async () => {
    mockOpenTab.value = true
    await choose(news())
    const { unmount } = await render(wrap(<BannerSlot />))
    expect(shown()).toBe(true)
    await unmount()
    await choose()
    await render(wrap(<BannerSlot />))
    await settle()
    await choose(b({ kind: 'maintenance', severity: 'critical', source: 'announcement', title: 'Back in ten minutes' }))
    expect(screen.getByText('Back in ten minutes')).toBeTruthy()
  })
  it('a message of the app itself is the answer to something just done, unless it says that it can wait', async () => {
    const { result } = await renderHook(() => useLocalBanners())
    await act(async () => { pushLocalBanner({ key: 'done', kind: 'success', title: 'Saved' }); pushLocalBanner({ key: 'missed', kind: 'reminder', title: 'Missed', source: 'signal' }) })
    expect(result.current.map((m) => [m.key, m.source])).toEqual([['done', 'local'], ['missed', 'signal']])
  })
  it('is empty until the engine has chosen something, then shows it; dismissing records it', async () => {
    await render(wrap(<BannerSlot />))
    expect(screen.queryByTestId('banner-slot')).toBeNull()
    await act(async () => publishFeed({ visible: [b()], hidden: [] }))
    expect(await screen.findByText('Hello there')).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Dismiss: Hello there'))
    expect((bannerStore.get() as any).dismissed.k1).toBeTruthy()
  })
  it('a route button opens the phone’s own screen for a web path, and following a promo dismisses it', async () => {
    await render(wrap(<BannerSlot />))
    await act(async () => publishFeed({ visible: [b({ primary: { label: 'See offer', action: { type: 'route', to: '/goals' } } })], hidden: [] }))
    await fireEvent.press(screen.getByLabelText('See offer'))
    expect(mockRouter.push).toHaveBeenCalledWith('/module/goals')
    expect((bannerStore.get() as any).dismissed.k1).toBeTruthy()
  })
})

describe('SmartToast', () => {
  it('shows once, ignores an identical one right after, and runs its button', async () => {
    const onPress = jest.fn()
    await render(wrap(<SmartToastHost />))
    await act(async () => { showSmartToast({ id: 't', title: 'Saved', action: { label: 'Undo', onPress } }) })
    expect(await screen.findByText('Saved')).toBeTruthy()
    expect(showSmartToast({ id: 't', title: 'Saved' })).toBe(false)
    await fireEvent.press(screen.getByLabelText('Undo'))
    expect(onPress).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull())
  })
})

/** An account with everything set but what a test leaves out. */
const account = ({ budget = true, routine = true, career = true, weight = true }: Record<string, boolean> = {}) => {
  mockTables = {
    user_settings: [{ id: 's', user_id: 'u', timezone: 'Asia/Kolkata', currency: 'INR', monthly_budget_paise: budget ? 3_000_000 : 0, habit_prefs: routine ? { routine: { wake: '06:30', bedtime: '22:30' } } : {}, banner_state: { v: 1, whatsnew: '99.0.0', at: 1 } }],
    goals: career ? [{ id: 'g', user_id: 'u', title: 'Lead a team', category: 'Career', status: 'active' }] : [],
    health_logs: weight ? [{ id: 'h', user_id: 'u', log_date: '2026-12-15', weight_kg: 70 }] : [],
  }
}
const host = async () => await render(wrap(<><BannerSlot /><SmartUiHost delayMs={0} /></>))
const slot = { timeout: 8000 }

describe('overdue tasks', () => {
  const day = (n: number) => addDays(todayStr('Asia/Kolkata'), n)
  const late = () => {
    account()
    mockTables.tasks = [3, 4, 5].map((n) => ({ id: `t${n}`, user_id: 'u', title: `Daily review: ${day(-n)}`, status: 'pending', priority: 'medium', due_date: day(-n) }))
    mockTables.notifications = [{ id: 'n1', user_id: 'u', dedupe_key: `src:tasks-overdue:${day(0)}`, kind: 'task', priority: 'high', title: '3 overdue tasks', body: 'as it was this morning', link: '/planner', read_at: null, dismissed_at: null, snoozed_until: null, created_at: new Date().toISOString() }]
  }
  it('are named in one line, with a way to the Planner', async () => {
    late()
    await host()
    expect(await screen.findByText('3 overdue tasks', {}, slot)).toBeTruthy()
    expect(screen.getByText(/^Daily review, 3 times since /)).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Open'))
    expect(mockRouter.push).toHaveBeenCalledWith('/planner')
  })
  it('are not announced above the Planner, which lists them itself', async () => {
    late()
    mockPath.value = '/planner'
    await host()
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)) })
    expect(screen.queryByTestId('banner-slot')).toBeNull()
  })
})

describe('missing information, end to end', () => {
  it('raises a banner naming what is missing; its button opens only that form; saving removes the banner', async () => {
    account({ budget: false })
    await host()
    expect(await screen.findByText('Set a monthly budget', {}, slot)).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Add now'))
    const field = await screen.findByLabelText(/Monthly budget/, {}, slot)
    expect(screen.queryByLabelText(/Wake-up time/)).toBeNull() // only what is missing
    // Validates before saving and keeps the sheet open.
    await fireEvent.press(screen.getByText('Save'))
    expect(await screen.findByText(/Enter an amount/, {}, slot)).toBeTruthy()
    await fireEvent.changeText(field, '30000')
    await fireEvent.press(screen.getByText('Save'))
    await waitFor(() => expect(screen.queryByLabelText(/Monthly budget/)).toBeNull(), slot)
    await waitFor(() => expect(screen.queryByText('Set a monthly budget')).toBeNull(), slot)
    expect(mockTables.user_settings[0].monthly_budget_paise).toBe(3_000_000)
  })

  it('several missing areas make one banner that opens the checklist', async () => {
    account({ budget: false, routine: false, career: false })
    await host()
    expect(await screen.findByText(/Finish setting up LifeTrack/, {}, slot)).toBeTruthy()
    expect(screen.getAllByTestId('banner')).toHaveLength(1)
    await fireEvent.press(screen.getByLabelText(/See what’s left/))
    expect(await screen.findByLabelText('Finance: open', {}, slot)).toBeTruthy()
    expect(screen.getByLabelText('Profile: done')).toBeTruthy()
  })

  it('"Don’t ask again" skips the details for good and the checklist can ask again', async () => {
    account({ budget: false })
    await host()
    await screen.findByText('Set a monthly budget', {}, slot)
    await fireEvent.press(screen.getByLabelText('Don’t ask again'))
    await waitFor(() => expect(screen.queryByText('Set a monthly budget')).toBeNull(), slot)
    expect((bannerStore.get() as any).skipped.finance_monthly_budget.on).toBe(true)
    await render(wrap(<SetupChecklist />))
    await fireEvent.press(await screen.findByLabelText('Ask me again about Finance', {}, slot))
    await waitFor(() => expect((bannerStore.get() as any).skipped.finance_monthly_budget.on).toBe(false))
  })

  it('a complete account sees no banner', async () => {
    account()
    await host()
    await new Promise((r) => setTimeout(r, 500))
    expect(screen.queryByTestId('banner')).toBeNull()
  })

  it('a dismissed banner stays dismissed after a restart', async () => {
    account({ budget: false })
    const first = await host()
    await fireEvent.press(await screen.findByLabelText(/^Dismiss/, {}, slot))
    await waitFor(() => expect(screen.queryByTestId('banner')).toBeNull(), slot)
    await bannerStore.flush()
    first.unmount()
    stopBannerStore()
    await startBannerStore('u')
    await host()
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByTestId('banner')).toBeNull()
  })
})

describe('the account’s saved state and unknown data', () => {
  const dismissedOnAccount = () => {
    account({ budget: false })
    mockTables.tasks = [{ id: 't', title: 'File tax', status: 'pending', priority: 'high', due_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) }]
    mockTables.user_settings[0].banner_state = { v: 1, whatsnew: '2.9.18', at: 1, prefs: { promotions: true, tips: true } }
  }

  it('chooses nothing before the account’s copy has arrived', async () => {
    dismissedOnAccount()
    let arrive = () => {}
    mockSlow.user_settings = new Promise<void>((r) => { arrive = r })
    await host()
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByTestId('banner')).toBeNull()
    await act(async () => arrive())
    expect(await screen.findByTestId('banner', {}, slot)).toBeTruthy()
  })

  it('still shows banners when the account’s copy never arrives', async () => {
    dismissedOnAccount()
    mockSlow.user_settings = new Promise(() => {})
    await host()
    expect(await screen.findByTestId('banner', {}, { timeout: ACCOUNT_WAIT_MS + 4000 })).toBeTruthy()
  }, 30_000)

  it('does not judge a goal while its milestones cannot be read', async () => {
    account()
    const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset * 86_400_000))
    mockTables.goals.push({ id: 'g2', title: 'Ship it', category: 'Work', status: 'active', due_date: day(2) })
    // A task due today is chosen in the same pass as the goals, so once it shows the goal has had its chance.
    mockTables.tasks = [{ id: 't', title: 'File tax', status: 'pending', priority: 'high', due_date: day(0) }]
    mockBroken = ['milestones']
    await host()
    expect(await screen.findByText(/high-priority task/, {}, slot)).toBeTruthy()
    expect(screen.queryByLabelText(/Show announcement/)).toBeNull() // it is the only banner
  })
})

describe('preferences and what’s new', () => {
  it('switching off product news is saved in the banner state', async () => {
    await render(wrap(<BannerPreferencesCard />))
    await fireEvent(screen.getByLabelText('Product news and offers'), 'valueChange', false)
    expect((bannerStore.get() as any).prefs.promotions).toBe(false)
  })
  it('the release notes open once for a returning person and never again for that version', async () => {
    account()
    mockTables.user_settings[0].banner_state = { v: 1, whatsnew: '1.0.0', at: 1 }
    bannerActions.releaseSeen('1.0.0')
    await host()
    expect(await screen.findByText(/What’s new/, {}, slot)).toBeTruthy()
    await fireEvent.press(screen.getByText('Got it'))
    await waitFor(() => expect(screen.queryByText(/What’s new/)).toBeNull(), slot)
    expect((bannerStore.get() as any).whatsnew).toBe('2.9.18')
  })
  it('opening the sheet from outside works for any section', async () => {
    account({ budget: false })
    await render(wrap(<SmartUiHost delayMs={0} />))
    await act(async () => openSmartModal({ modal: 'missing-info', section: 'finance' }))
    expect(await screen.findByLabelText(/Monthly budget/, {}, slot)).toBeTruthy()
  })
})

describe('announcements fetch', () => {
  const { fetchAnnouncements, subscribeAnnouncements } = require('../src/features/smart/announcements')
  const client = (result: { data?: any; error?: any } | Error) => {
    const q: any = { select: () => q, or: () => q, order: () => q, limit: () => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result)) }
    return { from: jest.fn(() => q) }
  }
  it('returns the live rows', async () => {
    const c = client({ data: [{ key: 'a' }], error: null })
    expect(await fetchAnnouncements(c)).toEqual([{ key: 'a' }])
    expect(c.from).toHaveBeenCalledWith('announcements')
  })
  it('is empty, never an error, when there is no project, the table is missing or the network fails', async () => {
    expect(await fetchAnnouncements(null)).toEqual([])
    expect(await fetchAnnouncements(client({ data: null, error: { message: 'relation "announcements" does not exist' } }))).toEqual([])
    expect(await fetchAnnouncements(client(new Error('offline')))).toEqual([])
  })
  it('stops listening when asked', () => {
    const channel: any = { on: jest.fn(() => channel), subscribe: jest.fn(() => channel) }
    const c = { channel: jest.fn(() => channel), removeChannel: jest.fn() }
    const off = subscribeAnnouncements(() => {}, c)
    expect(channel.on).toHaveBeenCalledWith('postgres_changes', expect.objectContaining({ table: 'announcements' }), expect.any(Function))
    off()
    expect(c.removeChannel).toHaveBeenCalledWith(channel)
    expect(subscribeAnnouncements(() => {}, null)()).toBeUndefined()
  })
})

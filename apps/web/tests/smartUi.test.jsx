import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { MotionGlobalConfig } from 'motion/react'
import { normalizeBanner } from '@lifetrack/core/banners'
import { overlays } from '@/features/smart/overlay'

vi.mock('@/services/db', () => ({ db: { upsert: vi.fn(async () => []), list: vi.fn(async () => []) } }))
vi.mock('@/hooks/store', () => ({ patch: vi.fn() }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u-ui', created_at: '2020-01-01T00:00:00Z' } }) }))
const account = vi.hoisted(() => ({ read: null })) // what useSettings answers; null = the usual loaded row
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => account.read ?? { settings: {}, row: { banner_state: {} }, loading: false } }))
vi.mock('@/features/notifications/drawerState', () => ({
  openNotificationDrawer: vi.fn(),
  closeNotificationDrawer: vi.fn(),
  useNotificationDrawerOpen: () => false,
}))

const { GlobalBanner, BannerCarousel, BannerCard } = await import('@/features/smart/GlobalBanner')
const { ContextualTooltip } = await import('@/features/smart/ContextualTooltip')
const { SmartToast, showSmartToast, resetSmartToasts } = await import('@/features/smart/SmartToast')
const { bannerStore, publishFeed, bannerActions, startBannerStore, stopBannerStore, useBannerSync, ACCOUNT_WAIT_MS } =
  await import('@/features/smart/state')
const { db } = await import('@/services/db')
const { openNotificationDrawer } = await import('@/features/notifications/drawerState')

const b = (over = {}) =>
  normalizeBanner({ key: 'k1', kind: 'promo', source: 'announcement', title: 'Hello there', body: 'A line of detail', ...over })
const Where = () => <output data-testid="where">{useLocation().pathname}</output>
const shell = (ui, path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      {ui}
      <Where />
    </MemoryRouter>,
  )

beforeEach(() => {
  localStorage.clear()
  startBannerStore('u-ui')
  publishFeed({ visible: [], hidden: [] })
  resetSmartToasts()
})
afterEach(() => {
  stopBannerStore()
  overlays.release('a')
})

describe('BannerCard', () => {
  it('shows title, body, icon, both buttons and a dismiss button, and reports what was pressed', async () => {
    const onAction = vi.fn()
    const onDismiss = vi.fn()
    const banner = b({
      primary: { label: 'See offer', action: { type: 'route', to: '/finance' } },
      secondary: { label: 'Later', action: { type: 'dismiss' } },
    })
    render(<BannerCard banner={banner} onAction={onAction} onDismiss={onDismiss} />)
    expect(screen.getByRole('status')).toHaveTextContent('Hello there')
    expect(screen.getByText('A line of detail')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'See offer' }))
    expect(onAction).toHaveBeenCalledWith({ type: 'route', to: '/finance' }, banner)
    await userEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(onAction).toHaveBeenLastCalledWith({ type: 'dismiss' }, banner)
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss: Hello there' }))
    expect(onDismiss).toHaveBeenCalledWith(banner)
  })
  it('has no dismiss button when the banner cannot be dismissed, and a critical one is an alert', () => {
    render(<BannerCard banner={b({ kind: 'maintenance', dismissible: false })} onAction={() => {}} onDismiss={() => {}} />)
    expect(screen.queryByRole('button', { name: /Dismiss/ })).toBeNull()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
  it('draws a built-in picture only for a known illustration', () => {
    const { container, rerender } = render(<BannerCard banner={b({ illustration: 'rocket' })} onAction={() => {}} onDismiss={() => {}} />)
    expect(container.querySelectorAll('svg[viewBox="0 0 64 64"]')).toHaveLength(1)
    rerender(<BannerCard banner={b({ illustration: 'http://evil.example/x.png' })} onAction={() => {}} onDismiss={() => {}} />)
    expect(container.querySelectorAll('svg[viewBox="0 0 64 64"]')).toHaveLength(0)
  })
})

describe('BannerCarousel', () => {
  const three = [b({ key: 'a', title: 'First' }), b({ key: 'b', title: 'Second' }), b({ key: 'c', title: 'Third' })]
  it('shows one banner with no controls when there is only one', () => {
    render(<BannerCarousel banners={three.slice(0, 1)} onAction={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText('First')).toBeVisible()
    expect(screen.queryByRole('button', { name: /Next announcement/ })).toBeNull()
    expect(screen.queryByRole('region').getAttribute('aria-roledescription')).toBeNull()
  })
  it('moves between banners with the arrows and the dots, and wraps around', async () => {
    render(<BannerCarousel banners={three} onAction={() => {}} onDismiss={() => {}} rotateMs={0} />)
    expect(screen.getByRole('region')).toHaveAttribute('aria-roledescription', 'carousel')
    await userEvent.click(screen.getByRole('button', { name: 'Next announcement' }))
    expect(await screen.findByText('Second')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show announcement 3 of 3' }))
    expect(await screen.findByText('Third')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next announcement' }))
    expect(await screen.findByText('First')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Previous announcement' }))
    expect(await screen.findByText('Third')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show announcement 3 of 3' })).toHaveAttribute('aria-current', 'true')
  })
  it('does not rotate by itself for someone who asked for less motion (and in these tests)', async () => {
    render(<BannerCarousel banners={three} onAction={() => {}} onDismiss={() => {}} rotateMs={50} />)
    await new Promise((r) => setTimeout(r, 200))
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.queryByText('Second')).toBeNull()
  })
  it('rotates by itself otherwise, and stops while the pointer is over it', async () => {
    MotionGlobalConfig.skipAnimations = false
    try {
      render(<BannerCarousel banners={three} onAction={() => {}} onDismiss={() => {}} rotateMs={150} />)
      expect(screen.getByText('First')).toBeInTheDocument()
      expect(await screen.findByText('Second', {}, { timeout: 3000 })).toBeInTheDocument()
      await userEvent.hover(screen.getByRole('region'))
      const held = screen.getByRole('region').textContent
      await new Promise((r) => setTimeout(r, 500))
      expect(screen.getByRole('region').textContent).toBe(held)
    } finally {
      MotionGlobalConfig.skipAnimations = true
    }
  })
})

describe('GlobalBanner', () => {
  /** The app goes out of sight (another app, a locked phone), or comes back. */
  const appIs = (state) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
  }
  const wait = (ms) => act(async () => void vi.advanceTimersByTime(ms))
  const choose = (...visible) => act(() => publishFeed({ visible, hidden: [] }))
  const slotShown = () => screen.queryByTestId('banner-slot') !== null
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('draws nothing when the engine chose nothing, and what it chose comes with the page', async () => {
    const page = shell(<GlobalBanner />)
    expect(slotShown()).toBe(false)
    page.unmount()
    choose(b())
    shell(<GlobalBanner />)
    expect(screen.getByTestId('banner')).toHaveTextContent('Hello there')
    choose()
    await waitFor(() => expect(slotShown()).toBe(false))
  })
  it('belongs to the page when it is chosen as the page opens (the choice depends on the page)', async () => {
    shell(<GlobalBanner />)
    await wait(100)
    choose(b())
    expect(slotShown()).toBe(true)
  })
  it('does not push down a page that is in use: it waits until the app has been out of sight', async () => {
    shell(<GlobalBanner />)
    await wait(500)
    choose(b())
    expect(slotShown()).toBe(false)
    appIs('hidden')
    expect(slotShown()).toBe(true)
    appIs('visible')
    await wait(500)
    expect(slotShown()).toBe(true) // it stays
    choose()
    await waitFor(() => expect(slotShown()).toBe(false))
    choose(b({ key: 'k2' }))
    expect(slotShown()).toBe(false) // and the next one waits again
  })
  it('is not put into a page that was there before the banner’s own code', () => {
    choose(b())
    shell(<GlobalBanner late />)
    expect(slotShown()).toBe(false)
  })
  it('a critical notice and the answer to what was just done do not wait', async () => {
    shell(<GlobalBanner late />)
    choose(b({ kind: 'maintenance', title: 'Back in ten minutes' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Back in ten minutes')
    choose()
    await waitFor(() => expect(slotShown()).toBe(false))
    choose(b({ key: 'done', kind: 'success', source: 'local', title: 'Your profile is complete' }))
    expect(screen.getByText('Your profile is complete')).toBeInTheDocument()
  })
  it('a route button navigates, and following an announcement dismisses it for good', async () => {
    choose(b({ primary: { label: 'See offer', action: { type: 'route', to: '/finance' } } }))
    shell(<GlobalBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'See offer' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/finance')
    expect(bannerStore.get().dismissed.k1).toBeTruthy()
  })
  it('has no button on the page the button would open', () => {
    choose(b({ kind: 'reminder', primary: { label: 'Open', action: { type: 'route', to: '/finance' } } }))
    shell(<GlobalBanner />, '/finance')
    expect(screen.getByText('Hello there')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Dismiss: Hello there' })).toBeVisible()
  })
  it('the drawer button opens the notification drawer; a missing-info button keeps the banner', () => {
    choose(
      b({
        kind: 'missing_info',
        primary: { label: 'Add now', action: { type: 'modal', modal: 'missing-info', section: 'finance' } },
        secondary: { label: 'Notifications', action: { type: 'drawer', drawer: 'notifications' } },
      }),
    )
    shell(<GlobalBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
    expect(openNotificationDrawer).toHaveBeenCalled()
    expect(bannerStore.get().dismissed).toEqual({})
  })
  it('dismissing records it in the store and on this device', async () => {
    choose(b())
    shell(<GlobalBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Hello there' }))
    expect(bannerStore.get().dismissed.k1).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('lifetrack:banners:u-ui')).dismissed.k1).toBeTruthy()
    await bannerStore.flush()
  })
  it('counts an impression once the banner has been on screen a moment, once per session', async () => {
    const page = shell(<GlobalBanner late />)
    choose(b())
    await wait(1300)
    expect(bannerStore.get().seen.k1).toBeUndefined() // chosen, but waiting for its place
    page.unmount()
    const next = shell(<GlobalBanner />)
    expect(bannerStore.get().seen.k1).toBeUndefined()
    await wait(1300)
    expect(bannerStore.get().seen.k1.n).toBe(1)
    next.unmount()
    shell(<GlobalBanner />)
    await wait(1300)
    expect(bannerStore.get().seen.k1.n).toBe(1) // shown again in the same session: not counted again
  })
})

describe('SmartToast', () => {
  it('renders the message and runs its button once', async () => {
    const onClick = vi.fn()
    const onDismiss = vi.fn()
    render(<SmartToast tone="success" title="Saved" description="All good" action={{ label: 'Undo', onClick }} onDismiss={onDismiss} />)
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
  it('an error tone is announced as an alert', () => {
    render(<SmartToast tone="danger" title="Nope" />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
  it('does not show the same toast twice in a short while', async () => {
    render(<Toaster />)
    expect(showSmartToast({ id: 'x', title: 'Once', now: 1000 })).toBe(true)
    expect(showSmartToast({ id: 'x', title: 'Once', now: 2000 })).toBe(false)
    expect(showSmartToast({ id: 'x', title: 'Once', now: 6000 })).toBe(true)
    expect(showSmartToast({ id: 'y', title: 'Other', now: 6001 })).toBe(true)
    expect(await screen.findAllByText('Once')).not.toHaveLength(0)
  })
})

describe('ContextualTooltip', () => {
  it('appears after a pause, and "Got it" makes it go away for good', async () => {
    const { unmount } = render(
      <ContextualTooltip id="demo" text="Skipped details can be added later." delayMs={0}>
        <button type="button">Target</button>
      </ContextualTooltip>,
    )
    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent('Skipped details can be added later.')
    await userEvent.click(within(note).getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
    expect(bannerStore.get().tips['tip:demo']).toBeGreaterThan(0)
    unmount()
    render(
      <ContextualTooltip id="demo" text="Skipped details can be added later." delayMs={0}>
        <button type="button">Target</button>
      </ContextualTooltip>,
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByRole('note')).toBeNull()
  })
  it('stays away when the person turned tips off, or when disabled', async () => {
    bannerActions.prefs({ tips: false })
    render(
      <ContextualTooltip id="off" text="Hint" delayMs={0}>
        <button type="button">Target</button>
      </ContextualTooltip>,
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByRole('note')).toBeNull()
  })
})

describe('account sync', () => {
  afterEach(() => {
    account.read = null
    vi.useRealTimers()
  })

  it('holds the banners back while the account is loading, but not for ever', async () => {
    vi.useFakeTimers()
    account.read = { settings: {}, row: null, loading: true }
    const { result } = renderHook(() => useBannerSync())
    expect(result.current).toBe(false)
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_WAIT_MS))
    expect(result.current).toBe(true)
  })

  it('stops waiting at once when reading the account failed', () => {
    account.read = { settings: {}, row: null, loading: false, error: 'no' }
    const { result } = renderHook(() => useBannerSync())
    expect(result.current).toBe(true)
  })

  it('sends a write that failed once the connection is back', async () => {
    db.upsert.mockClear()
    db.upsert.mockRejectedValueOnce(new Error('offline'))
    renderHook(() => useBannerSync())
    act(() => bannerActions.tip('tip:retry'))
    await act(() => bannerStore.flush())
    expect(db.upsert).toHaveBeenCalledTimes(1)
    act(() => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(db.upsert).toHaveBeenCalledTimes(2))
    expect(db.upsert.mock.calls[1][1][0].banner_state.tips['tip:retry']).toBeTruthy()
  })
})

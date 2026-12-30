import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { todayStr } from '@/lib/dates'
import { bannerStore, clearLocalBanners, useBannerFeed } from '@/features/smart/state'
import { freshBackend, renderApp, signedInUser, db } from './components/helpers'

// The smart banners through the real app and the in-browser backend: a missing detail raises a banner, the banner opens exactly that form, saving
// removes the banner, and what a person dismissed or skipped stays that way.
vi.setConfig({ testTimeout: 90_000 })

const ann = vi.hoisted(() => ({ rows: [] }))
vi.mock('@/features/smart/announcements', async (orig) => ({ ...(await orig()), useAnnouncements: () => ann.rows }))

const DAY = 86_400_000
const slot = { timeout: 30_000 }

/** An account that has been here a few days and has everything except what the test leaves out. */
async function setup({ budget = true, routine = true, career = true, weight = true, old = true, seen = '99.0.0' } = {}) {
  await freshBackend()
  await signedInUser('ann@example.com', 'Ann')
  await db.upsert(
    'user_settings',
    [
      {
        banner_state: seen ? { v: 1, whatsnew: seen, at: 1 } : {},
        monthly_budget_paise: budget ? 3_000_000 : 0,
        habit_prefs: routine ? { routine: { wake: '06:30', bedtime: '22:30' } } : {},
      },
    ],
    { onConflict: 'user_id' },
  )
  if (career) await db.insert('goals', [{ title: 'Lead a team', category: 'Career', status: 'active' }])
  if (weight) await db.insert('health_logs', [{ log_date: todayStr('Asia/Kolkata'), weight_kg: 70 }])
  if (old) vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * DAY })
}
beforeEach(() => {
  ann.rows = []
  clearLocalBanners() // module-level, so it would carry a success banner into the next test
})
afterEach(() => vi.useRealTimers())

/** A banner does not push the open page down: it takes its place when the app goes out of sight, as when the person looks at something else. */
const lookAway = () => {
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  hidden.mockRestore()
}
/** One has been chosen. */
const chosen = async () => {
  const feed = renderHook(() => useBannerFeed())
  await waitFor(() => expect(feed.result.current.visible).not.toEqual([]), slot)
  feed.unmount()
}
const banner = async () => {
  await chosen()
  lookAway()
  return screen.findByTestId('banner', {}, slot)
}
const noBanner = async () => {
  await new Promise((r) => setTimeout(r, 3500)) // the banner source starts a moment after the app opens
  lookAway()
  expect(screen.queryByTestId('banner')).toBeNull()
}

it('comes with the next page: the one that is open is not pushed down', async () => {
  await setup({ budget: false })
  renderApp('/habits')
  await chosen()
  expect(screen.queryByTestId('banner')).toBeNull()
  await userEvent.click(screen.getAllByRole('link', { name: 'Planner' })[0])
  expect(await screen.findByTestId('banner', {}, slot)).toHaveTextContent('Set a monthly budget')
})

describe('missing information', () => {
  it('raises a banner naming what is missing; its button opens only that form; saving removes the banner', async () => {
    await setup({ budget: false })
    renderApp('/')
    const b = await banner()
    expect(b).toHaveTextContent('Set a monthly budget')
    expect(b).toHaveTextContent('Missing: monthly budget')
    await userEvent.click(within(b).getByRole('button', { name: 'Add now' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getAllByRole('textbox')).toHaveLength(1) // only the missing field
    // Validates before saving, and keeps the form open.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText(/Enter an amount/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Monthly budget' }), '30,000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The reminder to set a budget is gone; what is left is the confirmation that the section is complete.
    await waitFor(() => expect(screen.queryByText('Set a monthly budget')).toBeNull())
    expect((await db.list('user_settings'))[0].monthly_budget_paise).toBe(3_000_000)
  })

  it('several missing areas make ONE banner that opens the checklist, whose rows open the right form', async () => {
    await setup({ budget: false, routine: false, career: false })
    renderApp('/')
    const b = await banner()
    expect(screen.getAllByTestId('banner')).toHaveLength(1)
    expect(b).toHaveTextContent(/Finish setting up LifeTrack · \d+% done/)
    await userEvent.click(within(b).getByRole('button', { name: /See what’s left/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('setup-finance')).toHaveAttribute('data-state', 'open')
    expect(within(dialog).getByTestId('setup-profile')).toHaveAttribute('data-state', 'done')
    await userEvent.click(within(within(dialog).getByTestId('setup-career')).getByRole('button', { name: /Add/ }))
    const form = await screen.findByRole('textbox', { name: 'Your career goal' }, slot)
    await userEvent.type(form, 'Become a staff engineer')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await db.list('goals')).some((g) => g.category === 'Career' && g.title === 'Become a staff engineer')).toBe(true)
  })

  it('"Don’t ask again" skips the details for good, on this device and in the saved copy', async () => {
    await setup({ budget: false })
    const first = renderApp('/')
    await userEvent.click(within(await banner()).getByRole('button', { name: 'Don’t ask again' }))
    await waitFor(() => expect(screen.queryByTestId('banner')).toBeNull())
    first.unmount()
    renderApp('/')
    await noBanner()
    await waitFor(async () => expect((await db.list('user_settings'))[0].banner_state.skipped.finance_monthly_budget.on).toBe(true), {
      timeout: 10_000,
    })
  })

  it('says nothing to an account that has only just been created', async () => {
    await setup({ budget: false, old: false })
    renderApp('/')
    await noBanner()
  })

  it('a complete account sees no banner at all', async () => {
    await setup()
    renderApp('/')
    await noBanner()
  })
})

describe('dismissal', () => {
  it('a dismissed banner stays dismissed after a reload, and the dismissal is saved on the account', async () => {
    await setup({ budget: false })
    const first = renderApp('/')
    await userEvent.click(within(await banner()).getByRole('button', { name: /^Dismiss/ }))
    await waitFor(() => expect(screen.queryByTestId('banner')).toBeNull())
    first.unmount()
    renderApp('/')
    await noBanner()
    await waitFor(
      async () =>
        expect(Object.keys((await db.list('user_settings'))[0].banner_state.dismissed).some((k) => k.includes('finance'))).toBe(true),
      { timeout: 10_000 },
    )
  })
})

describe('what’s new', () => {
  it('opens once for a returning person, names what changed, and never again for that version', async () => {
    await setup({ seen: '1.0.0' })
    const first = renderApp('/')
    const dialog = await screen.findByRole('dialog', {}, slot)
    expect(dialog).toHaveTextContent(/What.s new/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    first.unmount()
    renderApp('/')
    await new Promise((r) => setTimeout(r, 3500))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('announcements', () => {
  const row = (o) => ({ key: 'x', kind: 'feature', title: 'Something new', body: 'Have a look', enabled: true, audience: {}, ...o })
  it('shows a live announcement, never an expired one or one meant for the other app', async () => {
    await setup()
    ann.rows = [
      row({
        key: 'live',
        title: 'Live news',
        ends_at: new Date(Date.now() + DAY).toISOString(),
        cta_primary: { label: 'Take a look', action: { type: 'route', to: '/goals' } },
      }),
      row({ key: 'old', title: 'Old news', ends_at: new Date(Date.now() - 1000).toISOString() }),
      row({ key: 'phone', title: 'Phone news', audience: { platforms: ['mobile'] } }),
    ]
    renderApp('/')
    const b = await banner()
    expect(b).toHaveTextContent('Live news')
    expect(screen.queryByText('Old news')).toBeNull()
    expect(screen.queryByText('Phone news')).toBeNull()
    await userEvent.click(within(b).getByRole('button', { name: 'Take a look' }))
    await waitFor(() => expect(screen.queryByTestId('banner')).toBeNull()) // followed, so done with
  })
  it('a maintenance notice outranks setup banners', async () => {
    await setup({ budget: false })
    ann.rows = [row({ key: 'maint', kind: 'maintenance', title: 'Planned maintenance tonight' })]
    renderApp('/')
    const b = await banner()
    expect(b).toHaveTextContent('Planned maintenance tonight')
    expect(screen.getAllByTestId('banner')).toHaveLength(1)
  })
  it('switching announcements off in the notification preferences hides them', async () => {
    await setup()
    ann.rows = [row({ key: 'promo', kind: 'promo', title: 'A big sale' })]
    renderApp('/notifications?tab=prefs')
    expect(await banner()).toHaveTextContent('A big sale')
    await userEvent.click(await screen.findByRole('switch', { name: 'Product news and offers' }, slot))
    await waitFor(() => expect(screen.queryByText('A big sale')).toBeNull())
  })
})

describe('regressions', () => {
  const inDays = (n) => new Date(Date.now() + n * DAY).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

  it('does not judge a goal while its milestones cannot be read', async () => {
    await setup()
    await db.insert('goals', [{ title: 'Ship it', status: 'active', due_date: inDays(3) }])
    // A task due today is chosen in the same pass as the goals, so once it shows the goal has had its chance.
    await db.insert('tasks', [{ title: 'File tax', status: 'pending', priority: 'high', due_date: inDays(0) }])
    const list = db.list.bind(db)
    const spy = vi.spyOn(db, 'list').mockImplementation((t) => (t === 'milestones' ? Promise.reject(new Error('no')) : list(t)))
    try {
      renderApp('/')
      await banner()
      // Every banner in the slot is counted as shown a moment after it appears.
      const shown = () => [...bannerStore.session().shown]
      await waitFor(() => expect(shown().some((k) => k.startsWith('deadline:tasks:'))).toBe(true), slot)
      expect(shown().filter((k) => k.startsWith('deadline:goal:') || k.startsWith('goalwarn:'))).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('…and does warn about the same goal once they can', async () => {
    await setup()
    await db.insert('goals', [{ title: 'Ship it', status: 'active', due_date: inDays(3) }])
    renderApp('/')
    expect(await banner()).toHaveTextContent('Ship it')
  })

  it('waits for the account’s saved state, so what was dismissed elsewhere does not flash up', async () => {
    await setup()
    await db.upsert('user_settings', [{ banner_state: { v: 1, whatsnew: '99.0.0', dismissed: { 'ann:live': { at: 5, until: null } } } }], {
      onConflict: 'user_id',
    })
    localStorage.removeItem(`lifetrack:banners:${(await db.list('user_settings'))[0].user_id}`) // as after signing out
    const news = (key, title) => ({ key, kind: 'feature', title, enabled: true, audience: {} })
    ann.rows = [news('live', 'Live news'), news('z-fresh', 'Fresh news')] // "live" sorts first: it would lead if its dismissal were not known yet
    const list = db.list.bind(db)
    const spy = vi.spyOn(db, 'list').mockImplementation(async (t) => {
      if (t === 'user_settings') await new Promise((r) => setTimeout(r, 4000))
      return list(t)
    })
    try {
      renderApp('/')
      expect(await banner()).toHaveTextContent('Fresh news') // the very first banner drawn already knows about the dismissal
      expect(screen.queryByRole('button', { name: /Show announcement/ })).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})

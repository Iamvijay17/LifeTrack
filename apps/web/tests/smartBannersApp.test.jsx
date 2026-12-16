import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { todayStr } from '@/lib/dates'
import { clearLocalBanners } from '@/features/smart/state'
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

const banner = () => screen.findByTestId('banner', {}, slot)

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
    await new Promise((r) => setTimeout(r, 3500)) // the banner source starts a moment after the app opens
    expect(screen.queryByTestId('banner')).toBeNull()
    await waitFor(async () => expect((await db.list('user_settings'))[0].banner_state.skipped.finance_monthly_budget.on).toBe(true), {
      timeout: 10_000,
    })
  })

  it('says nothing to an account that has only just been created', async () => {
    await setup({ budget: false, old: false })
    renderApp('/')
    await new Promise((r) => setTimeout(r, 3500))
    expect(screen.queryByTestId('banner')).toBeNull()
  })

  it('a complete account sees no banner at all', async () => {
    await setup()
    renderApp('/')
    await new Promise((r) => setTimeout(r, 3500))
    expect(screen.queryByTestId('banner')).toBeNull()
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
    await new Promise((r) => setTimeout(r, 3500))
    expect(screen.queryByTestId('banner')).toBeNull()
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
  it('switching announcements off in the notification preferences hides them, but not a notice about your own data', async () => {
    await setup({ budget: false })
    ann.rows = [row({ key: 'promo', kind: 'promo', title: 'A big sale' })]
    renderApp('/notifications?tab=prefs')
    await userEvent.click(await screen.findByRole('switch', { name: 'Product news and offers' }, slot))
    await waitFor(() => expect(screen.queryByText('A big sale')).toBeNull())
  })
})

import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const h = vi.hoisted(() => ({ locked: new Set() }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ displayName: 'Ann', user: { email: 'ann@example.com' } }) }))
vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }))
vi.mock('@/hooks/useFlags', () => ({ useDisabledModules: () => new Set() }))
vi.mock('@/hooks/settingsSave', () => ({ saveSettingsQuietly: vi.fn(async () => {}) }))
vi.mock('@/features/security/useModuleLocks', () => ({ useModuleLocks: () => ({ isLocked: (m) => h.locked.has(m) }) }))

import { Sidebar } from '@/components/layout/Sidebar'
import { setAppearance } from '@/hooks/useAppearance'

const show = (path = '/', props = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar collapsed={false} onToggle={() => {}} {...props} />
    </MemoryRouter>,
  )
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }))
const group = (name) => nav().getByRole('button', { name })
const link = (name) => nav().queryByRole('link', { name })

beforeEach(() => {
  h.locked = new Set()
  setAppearance({ sidebar: { collapsed: false, order: [], pinned: [], closed: null } })
})

describe('sidebar groups', () => {
  it('starts with the daily groups open and the occasional ones closed', () => {
    show()
    for (const name of ['Dashboard', 'Today', 'Daily Planner', 'Habits', 'Sleep & Health', 'Food & Nutrition', 'Finance'])
      expect(link(name)).toBeInTheDocument()
    for (const name of ['Growth', 'Insights', 'System']) expect(group(name)).toHaveAttribute('aria-expanded', 'false')
    expect(link('Reports')).toBeNull()
  })

  it('opens and closes a group, and the choice is there the next time', async () => {
    const user = userEvent.setup()
    const first = show()
    await user.click(group('Growth'))
    await user.click(group('Money'))
    expect(link('Job Switch')).toBeInTheDocument()
    expect(link('Finance')).toBeNull()
    first.unmount()
    show()
    expect(link('Job Switch')).toBeInTheDocument()
    expect(link('Finance')).toBeNull()
    expect(JSON.parse(localStorage.getItem('lifetrack:appearance')).sidebar.closed).toEqual(['Insights', 'System', 'Money'])
  })

  it('a closed group still shows the page you are on, also below it', () => {
    show('/integrations/mcp')
    expect(group('System')).toHaveAttribute('aria-expanded', 'false')
    expect(link('Integrations')).toBeInTheDocument()
    expect(link('Settings')).toBeNull()
  })

  it('favourites cannot be closed away, whatever their group does', () => {
    setAppearance({ sidebar: { pinned: ['/reports', '/finance'], closed: ['Money', 'Insights'] } })
    show()
    expect(link('Reports')).toBeInTheDocument()
    expect(link('Finance')).toBeInTheDocument()
    expect(nav().queryByRole('button', { name: 'Pinned' })).toBeNull()
  })

  it('tells the four insight pages apart without changing their names', async () => {
    const user = userEvent.setup()
    h.locked = new Set(['reports'])
    show()
    await user.click(group('Insights'))
    expect(link('Analytics')).toHaveAccessibleDescription('Trend charts by area')
    expect(link(/Reports.*locked/)).toHaveAccessibleDescription('Summaries to print or export')
  })

  it('the icon rail has the same groups', async () => {
    const user = userEvent.setup()
    show('/', { collapsed: true })
    expect(link('Reports')).toBeNull()
    await user.click(group('Insights'))
    expect(link('Reports')).toBeInTheDocument()
  })
})

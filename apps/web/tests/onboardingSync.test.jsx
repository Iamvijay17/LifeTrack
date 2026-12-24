import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'

// The account's settings: `seeded` is false for a new account, `error` says why they could not be loaded.
const remote = vi.hoisted(() => ({ value: {}, seeded: true, error: null }))
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => {
    const row = remote.error ? null : { defaults_seeded: remote.seeded, onboarding_state: remote.value }
    return { settings: { onboarding_state: row?.onboarding_state }, row, loading: false, error: remote.error }
  },
}))
const seedDefaults = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/services/api', () => ({ seedDefaults }))
const user = vi.hoisted(() => ({ id: 'u-sync' }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: user.id } }) }))
vi.mock('@/services/db', () => ({ db: { upsert: vi.fn(async () => []) } }))
vi.mock('@/hooks/store', () => ({ patch: vi.fn(), tracked: (f) => f() }))

const { useOnboarding, useOnboardingSync, updateOnboarding, putOffOnboarding } = await import('@/hooks/useOnboarding')
const { useSeedDefaults } = await import('@/hooks/useSeedDefaults')

function Probe() {
  useOnboardingSync()
  return <output>{useOnboarding().status ?? 'none'}</output>
}

describe('onboarding sync: the newer copy wins', () => {
  beforeEach(() => {
    localStorage.clear()
    remote.value = {}
  })
  it('keeps a choice made on this device that the account has not received yet', () => {
    // The account still holds an older "in progress" copy (a save that had not finished when the page was reloaded).
    remote.value = { status: 'in_progress', step: 1, at: 1000 }
    const { getByRole } = render(<Probe />)
    act(() => putOffOnboarding())
    expect(getByRole('status')).toHaveTextContent('later')
    // Same page, reloaded: the account's older copy is read again and must not win.
    const again = render(<Probe />)
    expect(again.getAllByRole('status').at(-1)).toHaveTextContent('later')
  })
  it('adopts a newer copy from another device', () => {
    remote.value = { status: 'in_progress', step: 1, at: 1000 }
    render(<Probe />)
    act(() => updateOnboarding({ status: 'later' }))
    remote.value = { status: 'done', step: 0, at: Date.now() + 60_000 }
    const r = render(<Probe />)
    expect(r.getAllByRole('status').at(-1)).toHaveTextContent('done')
  })
})

describe('an account from before, on a device that knows nothing of it', () => {
  function Shell() {
    useSeedDefaults()
    return <Probe />
  }
  let n = 0
  beforeEach(() => {
    localStorage.clear()
    user.id = `u-${++n}`
    Object.assign(remote, { value: {}, seeded: true, error: null })
    seedDefaults.mockReset().mockResolvedValue()
  })
  it('settings that could not be loaded are not a new account: no welcome, and no defaults over what was deleted', () => {
    remote.error = 'No connection'
    const { getByRole, rerender } = render(<Shell />)
    expect(getByRole('status')).toHaveTextContent('none')
    remote.error = null
    remote.value = { status: 'done', at: 1000 }
    rerender(<Shell />)
    expect(getByRole('status')).toHaveTextContent('done')
    expect(seedDefaults).not.toHaveBeenCalled()
  })
  it('a new account gets both once its settings are there, and the defaults only once', () => {
    Object.assign(remote, { seeded: false, error: 'No connection' })
    const { getByRole, rerender } = render(<Shell />)
    expect(seedDefaults).not.toHaveBeenCalled()
    remote.error = null
    rerender(<Shell />)
    rerender(<Shell />)
    expect(getByRole('status')).toHaveTextContent('in_progress')
    expect(seedDefaults).toHaveBeenCalledTimes(1)
  })
  it('defaults that could not be saved are tried again', async () => {
    remote.seeded = false
    seedDefaults.mockRejectedValueOnce(new Error('No connection'))
    const { rerender } = render(<Shell />)
    await act(async () => {})
    rerender(<Shell />)
    expect(seedDefaults).toHaveBeenCalledTimes(2)
  })
})

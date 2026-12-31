import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react'
import { AppError } from '@/services/errors'
import { auth } from '@/services/auth'
import { security } from '@/services/security'
import * as sync from '@/sync'
import { freshBackend, renderApp, signedInUser } from './components/helpers'

// Opening LifeTrack without a connection: only when the server's last word for this account in this browser was that there is no app lock.
configure({ asyncUtilTimeout: 20_000 })
vi.setConfig({ testTimeout: 60_000 })

const KEY = 'lifetrack:no-app-lock'
const noNetwork = () => new AppError("Can't reach the server.", { isNetwork: true })
const app = () => screen.findByRole('navigation', { name: 'Main' })
const closed = () => screen.findByRole('heading', { name: "Can't check your security settings" })
const connection = (on) => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(on)
  window.dispatchEvent(new Event(on ? 'online' : 'offline'))
}
let uid
beforeEach(async () => {
  await freshBackend()
  await signedInUser('ann@example.com', 'Ann')
  uid = (await auth.getSession()).user.id
  localStorage.removeItem(KEY)
})
afterEach(() => vi.restoreAllMocks())

/** Opened with a connection and closed again. */
async function visit() {
  const { unmount } = renderApp('/')
  await waitFor(() =>
    expect(
      screen.queryByRole('navigation', { name: 'Main' }) ?? screen.queryByRole('dialog', { name: 'LifeTrack is locked' }),
    ).toBeTruthy(),
  )
  unmount()
}

describe('without a connection', () => {
  it('opens when there was no lock, and may show the copy kept on this device', async () => {
    await visit()
    expect(localStorage.getItem(KEY)).toBe(uid)
    connection(false)
    vi.spyOn(security, 'getState').mockRejectedValue(noNetwork())
    renderApp('/')
    await app()
    expect(sync.mayShowCopy('tasks')).toBe(true)
  })
  it('opens too while a server says nothing at all', async () => {
    await visit()
    vi.spyOn(security, 'getState').mockReturnValue(new Promise(() => {}))
    renderApp('/')
    await app()
  })
  it('stays closed with an app lock', async () => {
    await visit()
    await security.setPin('2486')
    await visit()
    expect(localStorage.getItem(KEY)).toBeNull()
    connection(false)
    vi.spyOn(security, 'getState').mockRejectedValue(noNetwork())
    renderApp('/')
    await closed()
    expect(sync.mayShowCopy('tasks')).toBe(false)
  })
  it('stays closed when the server never answered here, or answered for somebody else', async () => {
    connection(false)
    vi.spyOn(security, 'getState').mockRejectedValue(noNetwork())
    localStorage.setItem(KEY, 'somebody-else')
    renderApp('/')
    await closed()
  })
  it('stays closed when the server did answer, but with an error', async () => {
    await visit()
    vi.spyOn(security, 'getState').mockRejectedValue(new AppError('Something went wrong.', { code: 'XX000' }))
    renderApp('/')
    await closed()
  })
})

describe('when the connection is back', () => {
  it('a lock that was switched on elsewhere closes it', async () => {
    await visit()
    connection(false)
    const ask = vi.spyOn(security, 'getState').mockRejectedValue(noNetwork())
    renderApp('/')
    await app()
    ask.mockRestore()
    await security.setPin('2486')
    await security.lock()
    act(() => connection(true))
    expect(await screen.findByRole('dialog', { name: 'LifeTrack is locked' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })
  it('a closed app opens by itself', async () => {
    connection(false)
    const ask = vi.spyOn(security, 'getState').mockRejectedValue(noNetwork())
    renderApp('/')
    await closed()
    ask.mockRestore()
    act(() => connection(true))
    await app()
  })
  it('a sign-in that was ended elsewhere leads to the sign-in page', async () => {
    await visit()
    connection(false)
    const ask = vi.spyOn(security, 'getState').mockRejectedValue(noNetwork())
    renderApp('/')
    await app()
    ask.mockRejectedValue(new AppError('This session has ended.', { code: '28000' }))
    act(() => connection(true))
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull())
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})

it('signing out forgets the answer', async () => {
  renderApp('/')
  await app()
  await waitFor(() => expect(localStorage.getItem(KEY)).toBe(uid))
  await act(() => auth.signOut())
  expect(localStorage.getItem(KEY)).toBeNull()
})

it('signing out leaves nothing here of what was opened and searched for, also when it was done elsewhere while LifeTrack was closed', async () => {
  const words = () => Object.keys(localStorage).filter((k) => /^lifetrack:(recents|search|usage|banners):/.test(k))
  const search = () => localStorage.setItem(`lifetrack:search:queries:${uid}`, '["salary"]')
  search()
  const { unmount } = renderApp('/')
  await app()
  await waitFor(() => expect(words()).toHaveLength(2)) // the page that was opened too
  await act(() => auth.signOut())
  expect(words()).toEqual([])
  unmount()
  search()
  const heard = vi.spyOn(auth, 'onChange')
  renderApp('/')
  act(() => heard.mock.calls[0][0]('SIGNED_OUT', null)) // the first the app hears of anybody
  expect(words()).toEqual([])
})

describe('locked without a connection', () => {
  const locked = () => screen.findByRole('dialog', { name: 'LifeTrack is locked' })
  /** A lock that is open, then "Lock now" from the profile menu while the request does not arrive. The server goes on calling the app open. */
  async function lockUnheard() {
    await security.setPin('2486')
    const view = renderApp('/')
    await app()
    const lost = vi.spyOn(security, 'lock').mockRejectedValue(noNetwork())
    fireEvent.click(screen.getByRole('button', { name: /^Profile menu/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Lock now' }))
    await locked()
    await waitFor(() => expect(localStorage.getItem('lifetrack:lock-owed')).toBe(uid))
    return { ...view, lost }
  }
  it('stays locked when the connection is back, and the server is told', async () => {
    const { lost } = await lockUnheard()
    lost.mockRestore()
    act(() => connection(true))
    await waitFor(() => expect(localStorage.getItem('lifetrack:lock-owed')).toBeNull())
    expect((await security.getState()).locked).toBe(true)
    expect(await locked()).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
  })
  it('loading the page again does not open it either', async () => {
    const { unmount, lost } = await lockUnheard()
    unmount()
    lost.mockRestore()
    renderApp('/')
    expect(await locked()).toBeInTheDocument()
  })
})

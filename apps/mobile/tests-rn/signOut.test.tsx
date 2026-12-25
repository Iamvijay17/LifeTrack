// Signing out, without a connection too: the library must not hold it up, and nothing of this person stays behind.
const mockSteps: string[] = []
const mockPhone = { stored: null as any }
const mockSay = (what: string) => async () => { mockSteps.push(what) }
jest.mock('../src/lib/supabase', () => ({
  storedSession: { read: async () => mockPhone.stored, remove: () => mockSay('sign-in removed')() },
  authService: { getSession: async () => { mockSteps.push('library asked'); return { user: { id: 'from the library' } } }, signOut: () => mockSay('signed out')() },
}))
jest.mock('../src/data/savedCopyDevice', () => ({ savedCopy: { wipe: () => mockSay('copy removed')() } }))
jest.mock('../src/features/smart/state', () => ({ stopBannerStore: () => {}, forgetBannerState: (id: string) => mockSay(`banners of ${id}`)() }))
jest.mock('../src/features/search', () => ({ recentSearches: { wipe: () => mockSay('searches')() } }))
jest.mock('../src/features/fitness/useRestTimer', () => ({ restTimer: { skip: () => {} } }))
jest.mock('../src/features/quicklog', () => ({ quickLogs: { signOut: async () => {} } }))
jest.mock('../src/features/notifications', () => ({ pushService: { unregister: async () => {} }, snoozeAlerts: { signOut: async () => {} }, timerNotifier: { sync: async () => {} } }))

import { connection } from '../src/data/connection'
import { signOutCleanly } from '../src/lib/signOut'

beforeEach(() => { mockSteps.length = 0; mockPhone.stored = { user: { id: 'u1' } } })
afterEach(() => connection.reached())

it('with a connection the library signs out, so that the server hears of it', async () => {
  await signOutCleanly()
  expect(mockSteps).toEqual(['searches', 'banners of u1', 'copy removed', 'signed out'])
})
it('without one the sign-in is removed first, and the library is not asked who it was', async () => {
  connection.lost()
  await signOutCleanly()
  expect(mockSteps).toEqual(['searches', 'banners of u1', 'copy removed', 'sign-in removed', 'signed out'])
})
it('when the phone cannot say who it was, the library is asked', async () => {
  mockPhone.stored = null
  await signOutCleanly()
  expect(mockSteps).toContain('banners of from the library')
})

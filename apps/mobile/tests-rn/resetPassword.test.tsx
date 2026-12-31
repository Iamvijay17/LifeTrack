import { Alert, Text } from 'react-native'
import { router } from 'expo-router'
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'

// The link from the "reset password" email, with the real router, the real root and the real lock logic. It is good for one use, and signing in with it mounts
// the app anew. Nothing else may set a password without the current one.
const mockPhone: { session: any; tell: (event: string, session: any) => void } = { session: null, tell: () => {} }
const mockLock: { state: any } = { state: null }
const mockLinks = new Set<string>()
const mockUpdate = jest.fn(async (_password: string) => {})
const mockChange = jest.fn(async (_current: string, _next: string) => ({ othersSignedOut: true }))
const mockEmail = jest.fn(async (_to: string) => {})
let mockHold: Promise<void> | null = null

jest.mock('../src/lib/supabase', () => ({
  isConfigured: true,
  db: { list: async () => [], rpc: async () => null },
  storedSession: { read: async () => mockPhone.session, remove: async () => {}, renewAgain: () => {} },
  supabase: {
    auth: {
      startAutoRefresh: () => {}, stopAutoRefresh: () => {},
      exchangeCodeForSession: async (code: string) => {
        await mockHold
        if (!mockLinks.delete(code)) return { error: new Error('invalid flow state') }
        mockPhone.session = { user: { id: 'u1', email: 'ann@example.com', user_metadata: {} } }
        mockPhone.tell('PASSWORD_RECOVERY', mockPhone.session)
        return { error: null }
      },
    },
  },
  authService: {
    getSession: async () => mockPhone.session,
    onChange: (cb: any) => { mockPhone.tell = cb; return () => {} },
    updatePassword: (p: string) => mockUpdate(p),
    changePassword: (current: string, next: string) => mockChange(current, next),
    sendPasswordReset: (to: string) => mockEmail(to),
  },
}))
jest.mock('../src/lib/security', () => {
  const answer = async () => mockLock.state
  const verifyPin = async () => { mockLock.state = { ...mockLock.state, locked: false, sessionUnlocked: true }; return { ok: true, reason: null, triesLeft: null, lockoutSeconds: 0, signedOut: false, failedAttempts: 0 } }
  return { security: { getState: answer, unlockAfterLogin: answer, touch: async () => true, lock: async () => {}, verifyPin, deviceKeys: {} } }
})
jest.mock('../src/data/savedCopyDevice', () => ({ savedCopy: { setOwner: () => {}, setAccess: () => {}, wipe: async () => {}, forget: async () => {} } }))
jest.mock('../src/features/security/lastAnswerDevice', () => ({ lastAnswer: { has: async () => false, note: async () => {}, forget: async () => {} } }))
jest.mock('../src/features/security/deviceKey', () => ({ createDeviceKeys: () => ({ support: async () => null, localState: async () => ({ enrolled: false, broken: false, keyId: null }) }) }))
jest.mock('../src/features/widget/WidgetSync', () => ({ WidgetSync: () => null }))
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(() => Promise.resolve()), hideAsync: jest.fn(() => Promise.resolve()) }))

const Root = require('../app/_layout').default
const ResetPassword = require('../app/reset-password').default
const { AccountSection } = require('../src/features/settings/parts')
const { SmartToastHost } = require('../src/features/smart/SmartToast')

const NO_LOCK = { appLockEnabled: false, locked: false, lockScope: 'app', lockedModules: [], sessionUnlocked: true, autoLockSeconds: 300, pinLength: 4, lockoutSeconds: 0 }
const wait = (ms = 100) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
const stub = (text: string) => () => <Text>{text}</Text>
async function open(url: string, home = stub('the dashboard')) {
  await renderRouter({ _layout: Root, '(app)/index': home, '(auth)/index': stub('sign in'), 'auth-callback': stub('callback'), 'reset-password': ResetPassword } as any, { initialUrl: url })
  await wait()
}
beforeEach(() => { mockUpdate.mockClear(); mockLinks.clear(); mockLinks.add('good'); mockPhone.session = null; mockLock.state = NO_LOCK; mockHold = null })
afterEach(async () => { await cleanup() })

const LOCKED = { ...NO_LOCK, appLockEnabled: true, locked: true, sessionUnlocked: false }
const person = { user: { id: 'u1', email: 'ann@example.com', user_metadata: {} } }
const form = () => screen.queryByLabelText('Confirm password') !== null
const save = async (password: string) => {
  await fireEvent.changeText(screen.getByLabelText('New password'), password)
  await fireEvent.changeText(screen.getByLabelText('Confirm password'), password)
  await fireEvent.press(screen.getByRole('button', { name: 'Update password' }))
  await wait()
}

it('the link asks for a new password, and then LifeTrack opens', async () => {
  await open('/reset-password?code=good')
  expect([form(), screen.queryByText('the dashboard')]).toEqual([true, null])
  await save('short')
  expect(mockUpdate).not.toHaveBeenCalled()
  await save('correct horse')
  expect(mockUpdate.mock.calls).toEqual([['correct horse']])
  await waitFor(() => expect(screen.getByText('the dashboard')).toBeTruthy())
  expect(form()).toBe(false)
})
it('the app lock does not stand in the way of it, and stays closed', async () => {
  mockLock.state = LOCKED
  await open('/reset-password?code=good')
  expect([form(), screen.queryByLabelText('LifeTrack is locked')]).toEqual([true, null])
  await save('correct horse')
  expect([form(), screen.queryByText('the dashboard')]).toEqual([false, null])
  expect(screen.getByLabelText('LifeTrack is locked')).toBeTruthy()
})
it('a link opened while signed in does the same; "Keep the old one" goes on without', async () => {
  mockPhone.session = person
  await open('/')
  expect(screen.getByText('the dashboard')).toBeTruthy()
  await act(async () => { router.push('/reset-password?code=good' as never) })
  await wait()
  expect(form()).toBe(true)
  await fireEvent.press(screen.getByRole('button', { name: 'Keep the old one' }))
  await wait()
  expect(screen.getByText('the dashboard')).toBeTruthy()
  expect(mockUpdate).not.toHaveBeenCalled()
})
it.each(['/reset-password', '/reset-password?code=used'])('being signed in is not enough: %s asks for no password', async (url) => {
  mockPhone.session = person
  await open(url)
  expect([form(), screen.queryByText('Link problem') !== null]).toEqual([false, true])
  await fireEvent.press(screen.getByRole('button', { name: 'Back to LifeTrack' }))
  await wait()
  expect(screen.getByText('the dashboard')).toBeTruthy()
})
it('nor does the page while the server is still looking at the link', async () => {
  mockPhone.session = person
  mockHold = new Promise(() => {})
  await open('/reset-password?code=good')
  expect([form(), screen.queryByText('Verifying link…') !== null]).toEqual([false, true])
})

it('Settings asks for the current password, and can email the link to somebody who forgot it', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  mockPhone.session = person
  await open('/', () => <><AccountSection /><SmartToastHost /></>)
  const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)
  const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); await wait() }
  await type('New password', 'correct horse')
  await type('Confirm password', 'correct horse')
  await press('Change password')
  expect(mockChange).not.toHaveBeenCalled()

  await type('Current password', 'a guess')
  mockChange.mockRejectedValueOnce(new Error('Your current password is not correct.'))
  await press('Change password')
  expect(alert.mock.calls).toEqual([['Could not change the password', 'Your current password is not correct.']])
  expect(screen.getByLabelText('New password').props.value).toBe('correct horse')

  await type('Current password', 'the old one')
  await press('Change password')
  expect(mockChange).toHaveBeenLastCalledWith('the old one', 'correct horse')
  expect(['Current password', 'New password', 'Confirm password'].map((l) => screen.getByLabelText(l).props.value)).toEqual(['', '', ''])
  expect(screen.getByText('Password changed. Your other devices were signed out.')).toBeTruthy()

  await press('Forgot it? Email me a reset link')
  expect(mockEmail.mock.calls).toEqual([['ann@example.com']])
  expect(mockUpdate).not.toHaveBeenCalled()
})

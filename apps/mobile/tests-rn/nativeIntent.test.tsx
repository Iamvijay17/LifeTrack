import { Linking, Platform } from 'react-native'
import { PATIENCE_MS, redirectSystemPath } from '../app/+native-intent'

// The link that opens the app: Expo Router gives up on it after 150 ms and starts at "/", also when the phone is only slow to answer.
const ROOT = 'lifetrack:///'
const first = jest.spyOn(Linking, 'getInitialURL')
beforeEach(() => { Platform.OS = 'android'; first.mockReset() })
afterEach(() => jest.useRealTimers())

describe('the link that opens the app', () => {
  it('is followed when the phone knows it later than the router waits', async () => {
    first.mockImplementation(() => new Promise((r) => setTimeout(() => r('lifetrack://habits'), 400)))
    expect(await redirectSystemPath({ path: ROOT, initial: true })).toBe('lifetrack://habits')
  })
  it('an app opened by its icon starts at the root, also when the phone never answers or fails', async () => {
    first.mockResolvedValue(null)
    expect(await redirectSystemPath({ path: ROOT, initial: true })).toBe(ROOT)
    first.mockRejectedValue(new Error('no'))
    expect(await redirectSystemPath({ path: ROOT, initial: true })).toBe(ROOT)
    jest.useFakeTimers()
    first.mockReturnValue(new Promise(() => {}))
    const opened = redirectSystemPath({ path: ROOT, initial: true })
    await jest.advanceTimersByTimeAsync(PATIENCE_MS)
    expect(await opened).toBe(ROOT)
  })
  it('is not asked for again when the router has it, for a later link, or on iOS', async () => {
    expect(await redirectSystemPath({ path: 'lifetrack://planner', initial: true })).toBe('lifetrack://planner')
    expect(await redirectSystemPath({ path: ROOT, initial: false })).toBe(ROOT)
    Platform.OS = 'ios'
    expect(await redirectSystemPath({ path: ROOT, initial: true })).toBe(ROOT)
    expect(first).not.toHaveBeenCalled()
  })
})

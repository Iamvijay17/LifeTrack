import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ toast: vi.fn(), play: vi.fn(), saveWorkout: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(mocks.toast, { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/interaction/SoundManager', () => ({ sound: { play: mocks.play } }))
vi.mock('@/services/api', () => ({ saveWorkout: mocks.saveWorkout }))
vi.mock('@/components/shared/Confirm', () => ({ useConfirm: () => vi.fn() }))

const NOW = new Date('2026-11-02T18:00:00Z').getTime()
const button = (name) => screen.getByRole('button', { name })
const pass = (ms) => act(() => vi.advanceTimersByTime(ms))
/** A page load: a fresh module (and timer) reading whatever this browser saved. */
const load = async (file = 'RestTimer') => {
  vi.resetModules()
  return import(`../src/features/fitness/${file}.jsx`)
}

beforeEach(() => {
  localStorage.clear()
  Object.values(mocks).forEach((m) => m.mockReset())
  mocks.saveWorkout.mockResolvedValue({})
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('RestTimer', () => {
  it('starts by hand, counts down, adds 15 seconds and says when it is over', async () => {
    const { RestTimer } = await load()
    render(<RestTimer />)
    expect(screen.getByRole('tab', { name: '1:30' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: '1:00' }))
    button('Start rest').focus()
    fireEvent.click(button('Start rest'))
    const clock = screen.getByRole('timer', { name: 'Rest time left' })
    expect(clock).toHaveTextContent('1:00')
    expect(button('Skip rest')).toHaveFocus()
    pass(20_000)
    expect(clock).toHaveTextContent('0:40')
    fireEvent.click(button('Add 15 seconds of rest'))
    expect(clock).toHaveTextContent('0:55')
    // nothing is announced while it counts
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(clock.closest('[aria-live]')).toBeNull()
    pass(55_000)
    expect(screen.getByRole('status')).toHaveTextContent('Rest over')
    expect(mocks.play).toHaveBeenCalledExactlyOnceWith('notify')
    expect(mocks.toast).not.toHaveBeenCalled() // the form already says it
  })
  it('skip stops it without a cue', async () => {
    const { RestTimer } = await load()
    render(<RestTimer />)
    fireEvent.click(button('Start rest'))
    fireEvent.click(button('Skip rest'))
    pass(200_000)
    expect(screen.queryByRole('timer')).toBeNull()
    expect(mocks.play).not.toHaveBeenCalled()
    expect(localStorage.getItem('lifetrack:rest-timer')).toBeNull()
  })
  it('survives a reload with the right time left, and remembers the length', async () => {
    const first = await load()
    const page = render(<first.RestTimer />)
    fireEvent.click(screen.getByRole('tab', { name: '3:00' }))
    fireEvent.click(button('Start rest'))
    page.unmount()
    pass(60_000)
    const second = await load()
    render(<second.RestTimer />)
    expect(screen.getByRole('timer')).toHaveTextContent('2:00')
    fireEvent.click(button('Skip rest'))
    expect(screen.getByRole('tab', { name: '3:00' })).toHaveAttribute('aria-selected', 'true')
  })
  it('with the form closed it ends in a toast instead', async () => {
    const { RestTimer } = await load()
    const page = render(<RestTimer />)
    fireEvent.click(button('Start rest'))
    page.unmount()
    pass(90_000)
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('Rest over', expect.anything())
    render(<RestTimer />)
    expect(button('Start rest')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
  it('follows a skip made in another tab', async () => {
    const { RestTimer } = await load()
    render(<RestTimer />)
    fireEvent.click(button('Start rest'))
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'lifetrack:rest-timer', newValue: null })))
    expect(button('Start rest')).toBeInTheDocument()
  })
  it('works with storage blocked', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const blockedRead = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { RestTimer } = await load()
    render(<RestTimer />)
    fireEvent.click(button('Start rest'))
    pass(90_000)
    expect(screen.getByRole('status')).toHaveTextContent('Rest over')
    blocked.mockRestore()
    blockedRead.mockRestore()
  })
})

describe('in the workout form', () => {
  const routine = { id: 'r1', name: 'Push day', exercises: [{ name: 'Bench Press', sets: 1, reps: 8, weight_kg: 60 }] }
  it('a running rest never blocks saving, and does not save by itself', async () => {
    const { WorkoutDialog } = await load('WorkoutDialog')
    vi.useRealTimers()
    render(<WorkoutDialog open onOpenChange={() => {}} routines={[routine]} library={[]} today="2026-11-02" routineId="r1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Start rest' }))
    expect(screen.getByRole('timer')).toBeInTheDocument()
    expect(mocks.saveWorkout).not.toHaveBeenCalled()
    fireEvent.click(document.querySelector('button[type=submit]'))
    await waitFor(() => expect(mocks.saveWorkout).toHaveBeenCalledTimes(1))
    fireEvent.click(button('Skip rest'))
  })
})

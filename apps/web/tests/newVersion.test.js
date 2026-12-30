import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A release while the app is open: the tab loads the new version by itself, but never while someone is in the middle of something.
let version
let reload
const hide = (hidden) => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}
const type = (field, value) => {
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  document.body.innerHTML = '<textarea></textarea><input type="checkbox" />'
  version = await import('@/lib/newVersion')
  reload = vi.spyOn((await import('@/lib/pageReload')).page, 'reload').mockImplementation(() => {})
})
afterEach(() => {
  hide(false)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('a new version is in place while the app is open', () => {
  it('is loaded once nobody has touched the page for a minute', () => {
    version.loadNewVersion()
    expect(version.newVersionReady()).toBe(true)
    vi.advanceTimersByTime(50_000)
    window.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(50_000)
    expect(reload).not.toHaveBeenCalled()
    vi.advanceTimersByTime(15_000)
    expect(reload).toHaveBeenCalled()
  })

  it('or as soon as the tab is out of sight', () => {
    version.loadNewVersion()
    expect(reload).not.toHaveBeenCalled()
    hide(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'a dialog is open',
      () => document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>'),
      () => document.querySelector('[role=dialog]').remove(),
    ],
    [
      'something is typed in the page',
      () => type(document.querySelector('textarea'), 'Dear diary'),
      () => document.querySelector('textarea').remove(),
    ],
    [
      'something was chosen in a form on the page',
      () => {
        document.body.insertAdjacentHTML('beforeend', '<form><button type="button"><i></i></button></form>')
        document.querySelector('form i').click()
      },
      () => document.querySelector('form').remove(),
    ],
    [
      'the companion floats above other windows',
      () => (window.documentPictureInPicture = { window: {} }),
      () => delete window.documentPictureInPicture,
    ],
    ['a save is on its way', () => window.addEventListener('beforeunload', ask), () => window.removeEventListener('beforeunload', ask)],
  ])('waits while %s', (_, start, end) => {
    version.loadNewVersion()
    start()
    hide(true)
    vi.advanceTimersByTime(600_000)
    expect(reload).not.toHaveBeenCalled()
    end()
    vi.advanceTimersByTime(5_000)
    expect(reload).toHaveBeenCalled()
  })

  it('does not wait for a field that was emptied again, nor for a ticked box', () => {
    type(document.querySelector('textarea'), 'Milk')
    type(document.querySelector('textarea'), '')
    document.querySelector('input').dispatchEvent(new Event('input', { bubbles: true }))
    expect(version.holdsWork()).toBe(false)
  })
})

const ask = (e) => e.preventDefault()

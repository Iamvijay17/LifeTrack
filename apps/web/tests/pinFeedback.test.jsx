import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ play: vi.fn(), haptic: vi.fn() }))
vi.mock('@/lib/interaction/SoundManager', () => ({ sound: { play: mocks.play } }))
vi.mock('@/lib/interaction/haptics', () => ({ haptic: mocks.haptic }))

import { PinDots, PinKeypad } from '@/features/security/PinKeypad'

describe('PIN sound and vibration', () => {
  beforeEach(() => vi.clearAllMocks())

  it('clicks and buzzes for digits typed on the keyboard', () => {
    const onDigit = vi.fn()
    render(<PinKeypad onDigit={onDigit} />)
    fireEvent.keyDown(window, { key: '4' })
    expect(onDigit).toHaveBeenCalledWith('4')
    expect(mocks.play).toHaveBeenCalledWith('click')
    expect(mocks.haptic).toHaveBeenCalledWith('tick', 20)
  })

  it('says whether the PIN was wrong or right', () => {
    const { rerender } = render(<PinDots length={4} filled={4} />)
    expect(mocks.play).not.toHaveBeenCalled()
    rerender(<PinDots length={4} filled={0} status="error" />)
    expect(mocks.play).toHaveBeenLastCalledWith('error')
    expect(mocks.haptic).toHaveBeenLastCalledWith('error', [60, 60, 60])
    rerender(<PinDots length={4} filled={4} status="success" />)
    expect(mocks.play).toHaveBeenLastCalledWith('success')
  })
})

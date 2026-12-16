import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdjustDialog } from '@/features/recovery/AdjustDialog'
import { pickTime } from './pickers'

// The "Choose a time" dialog of Smart Recovery. The page recomputes its suggestion whenever data refreshes or the clock ticks, and that
// must never wipe what the person is in the middle of choosing (it did: a time picked by hand snapped back to the suggested one).
const source = { tasks: [], calendar_events: [], calendar_event_exceptions: [], task_reschedules: [] }
const ctx = { today: '2026-12-16', tz: 'Asia/Kolkata', nowMs: Date.parse('2026-12-16T03:30:00Z'), prefs: {} }
const suggestion = { id: 't1:2026-12-15:-', taskId: 't1', title: 'Write' }
const props = (initial, extra = {}) => ({
  open: true,
  onOpenChange: () => {},
  suggestion,
  initial,
  source,
  ctx,
  accepted: [],
  onSave: vi.fn(),
  ...extra,
})

describe('AdjustDialog', () => {
  it('starts from the suggestion when it opens', () => {
    render(<AdjustDialog {...props({ date: '2026-12-16', start: '09:30', end: '10:30' })} />)
    expect(screen.getByLabelText('Start time')).toHaveTextContent(/9:30/)
  })
  it('keeps a time chosen by hand when the page hands it a new, recomputed suggestion', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<AdjustDialog {...props({ date: '2026-12-16', start: '09:30', end: '10:30' })} />)
    await pickTime(user, screen.getByLabelText('Start time'), '16:30')
    expect(screen.getByLabelText('Start time')).toHaveTextContent(/4:30|16:30/)
    // the same values in a new object, and then a genuinely different suggestion time (the clock moved on)
    rerender(<AdjustDialog {...props({ date: '2026-12-16', start: '09:30', end: '10:30' })} />)
    rerender(<AdjustDialog {...props({ date: '2026-12-16', start: '09:45', end: '10:45' })} />)
    expect(within(screen.getByRole('dialog')).getByLabelText('Start time')).toHaveTextContent(/4:30|16:30/)
  })
  it('starts again from the suggestion when it is opened again, and for another task', () => {
    const { rerender } = render(<AdjustDialog {...props({ date: '2026-12-16', start: '09:30', end: '10:30' })} />)
    rerender(
      <AdjustDialog
        {...props(
          { date: '2026-12-16', start: '11:00', end: '12:00' },
          { suggestion: { ...suggestion, id: 't2:2026-12-14:-', taskId: 't2' } },
        )}
      />,
    )
    expect(screen.getByLabelText('Start time')).toHaveTextContent(/11:00|11:00 AM/)
    rerender(<AdjustDialog {...props({ date: '2026-12-16', start: '13:00', end: '14:00' }, { open: false })} />)
    rerender(<AdjustDialog {...props({ date: '2026-12-16', start: '13:00', end: '14:00' })} />)
    expect(screen.getByLabelText('Start time')).toHaveTextContent(/1:00|13:00/)
  })
})

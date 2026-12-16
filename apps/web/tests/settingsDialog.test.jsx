import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsDialog } from '@/features/recovery/SettingsDialog'
import { pickTime } from './pickers'

// Smart Recovery's settings. The settings object is replaced whenever the app refreshes them in the background; that must not undo an edit in progress.
describe('Recovery SettingsDialog', () => {
  it('keeps what is being edited when the saved settings are refreshed underneath it, and saves it', async () => {
    const user = userEvent.setup()
    const update = vi.fn(async () => {})
    const ui = (prefs, open = true) => <SettingsDialog open={open} onOpenChange={() => {}} prefs={prefs} update={update} />
    const { rerender } = render(ui({}))
    await pickTime(user, screen.getByLabelText('Day starts'), '08:00')
    rerender(ui({})) // a refresh: the same settings, a new object
    expect(screen.getByLabelText('Day starts')).toHaveTextContent(/8:00|08:00/)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ recovery_work_start: '08:00' }))
  })
  it('starts from the saved settings each time it opens', () => {
    const { rerender } = render(
      <SettingsDialog open={false} onOpenChange={() => {}} prefs={{ recovery_work_start: '07:00' }} update={async () => {}} />,
    )
    rerender(<SettingsDialog open onOpenChange={() => {}} prefs={{ recovery_work_start: '07:00' }} update={async () => {}} />)
    expect(screen.getByLabelText('Day starts')).toHaveTextContent(/7:00|07:00/)
  })
})

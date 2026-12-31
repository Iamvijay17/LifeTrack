import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// What runs beside the page: one part that breaks must not take the others, or the page, with it.
const broken = vi.hoisted(() => ({ name: '' }))
const ran = vi.hoisted(() => new Set())
const job = vi.hoisted(() => (name) => () => {
  if (broken.name === name) throw new Error(`${name} broke`)
  ran.add(name)
})
const part = vi.hoisted(() => (name) => () => {
  if (broken.name === name) throw new Error(`${name} broke`)
  return name
})
vi.mock('@/features/command/PaletteResults', () => ({}))
vi.mock('@/hooks/useSeedDefaults', () => ({ useSeedDefaults: () => {} }))
vi.mock('@/features/notifications/useReminderRunner', () => ({ useReminderRunner: job('reminders') }))
vi.mock('@/features/notifications/useSmartNotifications', () => ({ useSmartNotifications: job('smart notifications') }))
vi.mock('@/features/notifications/useNotificationDelivery', () => ({ useNotificationDelivery: job('delivery') }))
vi.mock('@/features/finance/useRecurringRunner', () => ({ useRecurringRunner: job('bills') }))
vi.mock('@/features/calendar/useCalendarAlerts', () => ({ useCalendarAlerts: job('calendar alerts') }))
vi.mock('@/features/automation/useAutomation', () => ({ useAutomationRunner: job('automations') }))
vi.mock('@/features/companion/useCompanionShortcut', () => ({ useCompanionShortcut: job('companion') }))
vi.mock('@/features/export/useUnfinishedRestore', () => ({ useUnfinishedRestore: job('unfinished restore') }))
vi.mock('@/features/notifications/NotificationDrawer', () => ({ NotificationDrawer: part('drawer') }))
vi.mock('@/components/sync/SyncCenter', () => ({ SyncCenter: part('sync window') }))
vi.mock('@/features/onboarding/OnboardingFlow', () => ({ OnboardingFlow: part('setup') }))
vi.mock('@/features/tour/Tours', () => ({ Tours: part('tours') }))
vi.mock('@/features/smart/SmartUiHost', () => ({ SmartUiHost: part('banners') }))
const reportError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/errorReporting', () => ({ reportError }))

import { AfterFirstPaint } from '@/components/layout/AfterFirstPaint'

const JOBS = ['reminders', 'smart notifications', 'delivery', 'bills', 'calendar alerts', 'automations', 'companion', 'unfinished restore']
const PARTS = ['drawer', 'sync window', 'setup', 'tours', 'banners']
const swallow = (e) => e.preventDefault()
beforeEach(() => {
  ran.clear()
  reportError.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.addEventListener('error', swallow)
})
afterEach(() => {
  window.removeEventListener('error', swallow)
  vi.restoreAllMocks()
})

it.each(['', ...JOBS, ...PARTS])('everything else goes on without "%s", and the fault is told', (name) => {
  broken.name = name
  render(
    <div data-testid="shell">
      <AfterFirstPaint />
    </div>,
  )
  expect([...ran]).toEqual(JOBS.filter((j) => j !== name))
  expect(screen.getByTestId('shell')).toHaveTextContent(PARTS.filter((p) => p !== name).join(''))
  expect(reportError).toHaveBeenCalledTimes(name ? 1 : 0)
})

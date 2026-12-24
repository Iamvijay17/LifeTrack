import '@testing-library/jest-dom/vitest'
import { beforeEach, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays, todayStr, zonedToMs } from '@/lib/dates'
import { db, freshBackend, renderApp, signedInUser } from './components/helpers'

// The Focus page and the Companion, which share one timer, through the real app and the in-browser backend: what is stored when a block ends.
// The first render compiles the lazily loaded page, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 })

const TZ = 'Asia/Kolkata'
let user
beforeEach(async () => {
  await freshBackend()
  user = (await signedInUser()).user
})
const leaveTimer = (t) =>
  localStorage.setItem(
    `lifetrack:focus-timer:${user.id}`,
    JSON.stringify({ mode: 'focus', pausedLeft: null, taskId: null, topicId: null, label: 'Reading', ...t }),
  )

it.each(['/focus', '/companion'])(
  '%s: a block that ran out last night, with LifeTrack closed, counts for last night and keeps its start time',
  async (page) => {
    const yesterday = addDays(todayStr(TZ), -1)
    const startedAt = zonedToMs(yesterday, '21:00', TZ)
    leaveTimer({ plannedMinutes: 25, startedAt, endsAt: startedAt + 25 * 60_000 })
    renderApp(page)
    await waitFor(async () => expect(await db.list('focus_sessions')).toHaveLength(1), { timeout: 40_000 })
    expect((await db.list('focus_sessions'))[0]).toMatchObject({
      session_date: yesterday,
      started_at: new Date(startedAt).toISOString(),
      actual_seconds: 1500,
      completed: true,
      label: 'Reading',
    })
  },
)

it.each([
  ['/focus', /stop & save/i],
  ['/companion', /^stop$/i],
])('%s: a block stopped early is saved for today with the time spent, from when it was started', async (page, stop) => {
  const startedAt = Date.now() - 10 * 60_000
  leaveTimer({ plannedMinutes: 25, startedAt, endsAt: startedAt + 25 * 60_000 })
  renderApp(page)
  await userEvent.click(await screen.findByRole('button', { name: stop }, { timeout: 40_000 }))
  await waitFor(async () => expect(await db.list('focus_sessions')).toHaveLength(1))
  const [saved] = await db.list('focus_sessions')
  expect(saved).toMatchObject({ session_date: todayStr(TZ), started_at: new Date(startedAt).toISOString(), completed: false })
  expect(saved.actual_seconds).toBeGreaterThanOrEqual(599)
  expect(saved.actual_seconds).toBeLessThan(700)
})

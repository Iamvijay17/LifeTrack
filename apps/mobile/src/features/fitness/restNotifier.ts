// Keeps at most one OS notification scheduled for the end of the running rest. Never asks for permission. Dependencies injected for tests.
import { restLeft } from '@lifetrack/core/restTimer'

export interface Rest { seconds: number; endsAt: number }
export interface RestNotifierDeps {
  schedule: (content: { title: string; body: string; data: Record<string, unknown> }, seconds: number) => Promise<string>
  cancel: (id: string) => Promise<void>
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> }
  /** true when the OS lets us show notifications; must not prompt */
  canNotify: () => Promise<boolean>
  now?: () => number
}
const KEY = 'lifetrack:rest-notification'

// kind 'timer' keeps it quiet while the app is open (see presentationFor): the app gives its own cue then.
export const REST_NOTIFICATION = { title: 'Rest over', body: 'Ready for your next set.', data: { kind: 'timer', link: '/fitness' } }

export function createRestNotifier(d: RestNotifierDeps) {
  const now = d.now ?? (() => Date.now())
  const apply = async (rest: Rest | null) => {
    const old = await d.storage.getItem(KEY)
    if (old) { await d.cancel(old).catch(() => {}); await d.storage.removeItem(KEY) }
    const seconds = restLeft(rest, now())
    if (seconds < 1 || !(await d.canNotify())) return
    await d.storage.setItem(KEY, await d.schedule(REST_NOTIFICATION, seconds))
  }
  let queue: Promise<void> = Promise.resolve()
  return {
    /** Schedule for this rest, replacing any earlier one; null cancels. One at a time, so quick taps on +15 s can't leave a stray alert. */
    sync: (rest: Rest | null) => (queue = queue.then(() => apply(rest)).catch(() => { /* the timer still works without notifications */ })),
  }
}

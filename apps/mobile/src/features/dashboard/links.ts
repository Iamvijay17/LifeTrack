import { withRecord } from '../../lib/deepLinks'

/** Where a row of Home's Today and Upcoming lists leads: the screen, and the kind of record its `refId` is (see useOpenRecord). */
const TARGET: Record<string, [route: string, record?: string]> = {
  overdue: ['/planner?day=today'], // the Planner stays on the day it was left on, and lists overdue tasks only under today
  task: ['/planner', 'task'],
  habit: ['/habits', 'habit'],
  workout: ['/module/fitness', 'workout'],
  interview: ['/module/jobs', 'application'],
  followup: ['/module/jobs', 'application'],
  goal: ['/module/goals', 'goal'],
  milestone: ['/module/goals', 'goal'],
  reminder: ['/module/notifications', 'reminder'],
  revision: ['/module/learning', 'topic'],
  bill: ['/finance', 'recurring'],
  recurring: ['/finance', 'recurring'],
}

/** The route of an item of todayAgenda() or upcomingItems() (@lifetrack/core), with the record to open on it. */
export function itemRoute(i: { id: string; kind: string; refId?: string; date?: string; done?: boolean }, today: string): string {
  if (i.kind === 'event') {
    const occurrence = i.id.split('@')[1] // of a repeating event, this one and not the first
    return withRecord(`/module/calendar?date=${i.date ?? today}${occurrence ? `&on=${occurrence}` : ''}`, 'event', i.refId)
  }
  const [route, record] = TARGET[i.kind] ?? ['/']
  if (!record || (i.kind === 'workout' && !i.done)) return route // a planned workout is not a record yet: refId is its routine
  return withRecord(route, record, i.refId)
}

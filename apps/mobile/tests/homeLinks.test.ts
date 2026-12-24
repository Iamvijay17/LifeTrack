import { describe, expect, it } from 'vitest'
import { itemRoute } from '../src/features/dashboard/links'

const TODAY = '2026-12-24'
const id = '00000000-0000-4000-8000-000000000001'
const to = (kind: string, o = {}) => itemRoute({ id, kind, refId: id, ...o }, TODAY)

describe('where a row of Today or Upcoming leads', () => {
  it.each([
    ['task', `/planner?open=task:${id}`], ['habit', `/habits?open=habit:${id}`],
    ['interview', `/module/jobs?open=application:${id}`], ['followup', `/module/jobs?open=application:${id}`],
    ['goal', `/module/goals?open=goal:${id}`], ['milestone', `/module/goals?open=goal:${id}`],
    ['reminder', `/module/notifications?open=reminder:${id}`], ['revision', `/module/learning?open=topic:${id}`],
    ['bill', `/finance?open=recurring:${id}`], ['recurring', `/finance?open=recurring:${id}`],
  ])('%s: its record', (kind, route) => { expect(to(kind)).toBe(route) })
  it('an event: its day and which one of a repeating event', () => {
    expect(to('event', { id: `event-${id}@2026-12-26`, date: '2026-12-27' })).toBe(`/module/calendar?date=2026-12-27&on=2026-12-26&open=event:${id}`)
    expect(to('event', { id: `event-${id}` })).toBe(`/module/calendar?date=${TODAY}&open=event:${id}`)
  })
  it('a workout only once it was done: until then its id is the routine it is planned from', () => {
    expect(to('workout')).toBe('/module/fitness')
    expect(to('workout', { done: true })).toBe(`/module/fitness?open=workout:${id}`)
  })
  it('only the screen for what is not one record, or has no usable id', () => {
    expect(to('overdue', { refId: undefined })).toBe('/planner?day=today')
    expect(to('interview', { refId: undefined })).toBe('/module/jobs')
    expect(to('something new')).toBe('/')
  })
})

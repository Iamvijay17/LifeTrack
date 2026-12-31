import { beforeEach, describe, expect, it } from 'vitest'
import { isPublicPath, needsSession, pathFromUrl, peekPending, recordFromParam, rememberPending, takePending, webLinkToRoute, withRecord } from '../src/lib/deepLinks'

describe('webLinkToRoute (notification.link → mobile route)', () => {
  it('tab pages keep their path; modules move under /module; unknown → dashboard', () => {
    expect(['/planner', '/habits', '/finance', '/'].map(webLinkToRoute)).toEqual(['/planner', '/habits', '/finance', '/'])
    expect(['/learning', '/fitness', '/jobs', '/health', '/focus', '/notes', '/goals', '/analytics', '/settings', '/notifications'].map(webLinkToRoute))
      .toEqual(['/module/learning', '/module/fitness', '/module/jobs', '/module/health', '/module/focus', '/module/notes', '/module/goals', '/module/analytics', '/module/settings', '/module/notifications'])
    expect(['', null, undefined, '/nope', '/module/nope', 'javascript:alert(1)', '//evil.com/x'].map(webLinkToRoute)).toEqual(['/', '/', '/', '/', '/', '/', '/'])
  })
  it('tolerates query strings, trailing slashes, absolute URLs and pages without a mobile screen', () => {
    expect(webLinkToRoute('/learning?tab=goals')).toBe('/module/learning')
    expect(webLinkToRoute('/finance/')).toBe('/finance')
    expect(webLinkToRoute('/finance?view=bills')).toBe('/finance?view=bills')
    expect(webLinkToRoute('/finance?view=billsx')).toBe('/finance')
    expect(webLinkToRoute('https://lifetrack.app/habits#x')).toBe('/habits')
    expect(webLinkToRoute('/reports')).toBe('/module/analytics')
    expect(webLinkToRoute('/module/jobs')).toBe('/module/jobs')
    expect(webLinkToRoute('/search?q=tea')).toBe('/module/search')
  })
  it('a routine that failed opens the history it can be retried from', () => {
    expect(['/automation/history', '/automation', '/time', '/then-now', '/security'].map(webLinkToRoute)).toEqual(['/module/routines?tab=history', '/module/routines', '/module/time', '/module/then-now', '/module/security'])
  })
  it('a calendar alert opens the calendar on its day', () => {
    expect(webLinkToRoute('/calendar')).toBe('/module/calendar')
    expect(webLinkToRoute('/calendar?view=day&date=2026-12-24')).toBe('/module/calendar?date=2026-12-24')
    expect(webLinkToRoute('/calendar?date=2026-12-24x')).toBe('/module/calendar')
    expect(webLinkToRoute('/planner?date=2026-12-24')).toBe('/planner')
  })
  it('keeps the named section of the health screen (the weekly recap notification)', () => {
    expect(webLinkToRoute('/health?tab=insights')).toBe('/module/health?tab=insights')
    expect(webLinkToRoute('/health?x=1&tab=insights#y')).toBe('/module/health?tab=insights')
  })
  it('keeps the part of the notifications page a link is about; other screens have none', () => {
    expect(webLinkToRoute('/notifications?tab=reminders')).toBe('/module/notifications?tab=reminders')
    expect(webLinkToRoute('/goals?tab=dashboard')).toBe('/module/goals')
  })
})
describe('a link that names a record', () => {
  const ID = '3f2a9c14-7d5e-4b1a-9c3d-0a1b2c3d4e5f'
  it('opens that record on its screen', () => {
    expect(webLinkToRoute(`/notes?note=${ID}`)).toBe(`/module/notes?open=note:${ID}`)
    expect(webLinkToRoute(`/jobs?x=1&app=${ID}#y`)).toBe(`/module/jobs?open=application:${ID}`)
    expect(webLinkToRoute(`https://lifetrack.app/notes?note=${ID}`)).toBe(`/module/notes?open=note:${ID}`)
  })
  it('a bad, missing or misplaced id is ignored: the screen opens as before', () => {
    for (const id of ['', 'undefined', 'null', '../settings', `${ID}x`, `${ID}%26tab=x`, 'a b']) expect(webLinkToRoute(`/notes?note=${id}`)).toBe('/module/notes')
    expect(webLinkToRoute(`/notes?app=${ID}`)).toBe('/module/notes')
    expect(webLinkToRoute(`/notes#?note=${ID}`)).toBe('/module/notes')
    expect(webLinkToRoute(`/goals?note=${ID}`)).toBe('/module/goals')
    expect(webLinkToRoute(`/nope?note=${ID}`)).toBe('/')
  })
  it('the parameter is written and read by the same two functions', () => {
    expect(withRecord('/module/calendar?date=2026-12-24', 'event', ID)).toBe(`/module/calendar?date=2026-12-24&open=event:${ID}`)
    expect(withRecord('/planner', 'task', 'nope')).toBe('/planner')
    expect(recordFromParam(`task:${ID}`)).toEqual({ kind: 'task', id: ID })
    for (const bad of [undefined, null, '', ID, 'task:', 'task:1', `:${ID}`, `task:${ID}:x`, [`task:${ID}`, `goal:${ID}`]]) expect(recordFromParam(bad)).toBeNull()
  })
})
describe('pathFromUrl', () => {
  it('custom scheme, https, dev-client wrapper and plain paths', () => {
    expect(pathFromUrl('lifetrack://planner')).toBe('/planner')
    expect(pathFromUrl('lifetrack://module/jobs?x=1')).toBe('/module/jobs')
    expect(pathFromUrl('lifetrack://')).toBe('/')
    expect(pathFromUrl('lifetrack://reset-password?code=abc')).toBe('/reset-password')
    expect(pathFromUrl('https://lifetrack.app/finance')).toBe('/finance')
    expect(pathFromUrl('exp+lifetrack://expo-development-client/?url=x')).toBe('/') // dev-client launcher link: not an app destination
    expect(pathFromUrl('exp://192.168.1.2:8081/--/planner')).toBe('/planner')
    expect(pathFromUrl('/habits?a=1')).toBe('/habits')
    expect(pathFromUrl('')).toBeNull()
    expect(pathFromUrl(null)).toBeNull()
    expect(pathFromUrl('not a url')).toBeNull()
  })
})
describe('sign-in gating', () => {
  beforeEach(() => { takePending() })
  it('knows which paths are public', () => {
    expect(['/sign-in', '/auth-callback', '/reset-password'].every(isPublicPath)).toBe(true)
    expect(['/planner', '/module/jobs', '/'].some(isPublicPath)).toBe(false)
    expect(needsSession('/module/jobs')).toBe(true)
    expect(needsSession('/')).toBe(false)
    expect(needsSession('/sign-in')).toBe(false)
    expect(needsSession(null)).toBe(false)
  })
  it('remembers a protected target once and hands it out exactly once', () => {
    rememberPending('/module/jobs')
    expect(peekPending()).toBe('/module/jobs')
    expect(takePending()).toBe('/module/jobs')
    expect(takePending()).toBeNull()
  })
  it('never remembers public or empty targets', () => {
    rememberPending('/sign-in'); rememberPending('/'); rememberPending(null)
    expect(peekPending()).toBeNull()
  })
})

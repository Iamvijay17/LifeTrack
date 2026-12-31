import { describe, expect, it, vi } from 'vitest'
import { describeError, errorKey, scrub, sendErrorReport } from '../src/errorReport'

const thrown = (message, stack) => Object.assign(new Error(message), { stack })

describe('what is told about an error', () => {
  it('is its message, the first lines of the stack and the page', () => {
    const stack = ['Error: boom', ...Array.from({ length: 20 }, (_, i) => `    at f${i} (index.js:${i}:1)`)].join('\n')
    const report = describeError('frontend', thrown('boom', stack), '/tasks')
    expect(report).toEqual({ category: 'frontend', message: 'boom', stack: stack.split('\n').slice(0, 8).join('\n'), route: '/tasks' })
    expect(describeError('sync', thrown('x'.repeat(900), 'y'.repeat(9000)))).toMatchObject({ message: 'x'.repeat(300), stack: 'y'.repeat(2000), route: '' })
  })
  it('works with whatever was thrown, and is nothing when there is nothing to say', () => {
    expect(describeError('frontend', 'just words')).toMatchObject({ message: 'just words', stack: '' })
    expect(describeError('frontend', { message: 'like an error' })).toMatchObject({ message: 'like an error' })
    for (const nothing of [null, undefined, '', new Error('')]) expect(describeError('frontend', nothing)).toBeNull()
  })
  it('holds nothing secret', () => {
    const jwt = 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4'
    expect(scrub(`Bearer ${jwt}, lt_live_abcdef123456, /cb?code=abc123&x=1#access_token=zzz`)).toBe('Bearer [token], [secret], /cb?code=[redacted]&x=1#access_token=[redacted]')
    expect(describeError('network', thrown(`no ${jwt}`, `at https://a.b/?token=${jwt}`))).toMatchObject({ message: 'no [token]', stack: 'at https://a.b/?token=[redacted]' })
  })
  it('two reports are the same error when the message and the place in the code are', () => {
    const at = (line, category = 'frontend') => errorKey(describeError(category, thrown('boom', `Error: boom\n    at f (index.js:${line}:1)`), `/page/${line}`))
    expect(at(1)).toBe(at(1))
    expect(new Set([at(1), at(2), at(1, 'sync')]).size).toBe(3)
  })
})

describe('sending', () => {
  const report = { category: 'frontend', message: 'boom', stack: 's', route: '/tasks' }
  const answer = (result) => ({ rpc: vi.fn(async () => { if (result instanceof Error) throw result; return result }) })
  it('goes to the error log of the database', async () => {
    const supabase = answer({ data: true, error: null })
    expect(await sendErrorReport(supabase, report, 'phone 2.9.76')).toBe(true)
    expect(supabase.rpc).toHaveBeenCalledWith('report_client_error', { p_category: 'frontend', p_message: 'boom', p_stack: 's', p_route: '/tasks', p_release: 'phone 2.9.76' })
  })
  it('says when it is worth sending again, and never fails', async () => {
    expect(await sendErrorReport(answer({ data: null, error: { code: '', message: 'TypeError: Network request failed' } }), report, '')).toBe(false)
    expect(await sendErrorReport(answer(new Error('gone')), report, '')).toBe(false)
    expect(await sendErrorReport(answer({ data: null, error: { code: 'PGRST202', message: 'no such function' } }), report, '')).toBe(true) // a database without the log never will take it
  })
})

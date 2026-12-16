import { describe, expect, it } from 'vitest'
import { sleepDetailsToForm, sleepDetailsToPayload, sleepMinutesPatch, sleepQualityLabel } from '../src'

describe('sleep details', () => {
  it('labels a rating, and nothing for a missing or unknown one', () => {
    expect(sleepQualityLabel(1)).toBe('Very poor')
    expect(sleepQualityLabel(5)).toBe('Excellent')
    expect([sleepQualityLabel(null), sleepQualityLabel(undefined), sleepQualityLabel(9)]).toEqual([null, null, null])
  })

  it('turns a stored log into form text, with blanks for what is not set', () => {
    expect(sleepDetailsToForm(null)).toEqual({ sleep_quality: '', refreshed: '', sleep_latency_minutes: '', awakenings: '', awake_minutes: '', sleep_disturbances: [], sleep_environment: '' })
    const stored = { sleep_quality: 4, awake_minutes: 0, sleep_disturbances: ['Noise'], sleep_environment: 'Warm', refreshed: null }
    const form = sleepDetailsToForm(stored)
    expect(form).toMatchObject({ sleep_quality: '4', awake_minutes: '0', refreshed: '', sleep_disturbances: ['Noise'], sleep_environment: 'Warm' })
    expect(form.sleep_disturbances).not.toBe(stored.sleep_disturbances)
  })

  it('sends only fields that have a value', () => {
    expect(sleepDetailsToPayload({})).toEqual({})
    expect(sleepDetailsToPayload({ sleep_quality: '3', awakenings: '0', sleep_disturbances: ['Light'], sleep_environment: '  Dark  ' })).toEqual({
      sleep_quality: 3,
      awakenings: 0,
      sleep_disturbances: ['Light'],
      sleep_environment: 'Dark',
    })
  })

  it('clears a field the stored log already has', () => {
    const stored = { sleep_quality: 3, refreshed: 2, sleep_latency_minutes: 5, awakenings: 1, awake_minutes: 2, sleep_disturbances: ['Noise'], sleep_environment: 'x' }
    expect(sleepDetailsToPayload(sleepDetailsToForm(null), stored)).toEqual({
      sleep_quality: null,
      refreshed: null,
      sleep_latency_minutes: null,
      awakenings: null,
      awake_minutes: null,
      sleep_disturbances: [],
      sleep_environment: '',
    })
  })
})

describe('sleepMinutesPatch', () => {
  const stored = { bedtime: '23:00:00', wake_time: '07:00:00', sleep_minutes: 450 }

  it('leaves a stored duration alone while the two times are unchanged', () => {
    expect(sleepMinutesPatch({ bedtime: '23:00', wake_time: '07:00' }, stored, 480)).toEqual({})
    expect(sleepMinutesPatch({ bedtime: '', wake_time: '' }, { sleep_minutes: 450 }, null)).toEqual({})
  })

  it('sends the new duration when a time changes or is cleared, or nothing was stored', () => {
    expect(sleepMinutesPatch({ bedtime: '22:00', wake_time: '07:00' }, stored, 540)).toEqual({ sleep_minutes: 540 })
    expect(sleepMinutesPatch({ bedtime: '23:00', wake_time: '06:00' }, stored, 420)).toEqual({ sleep_minutes: 420 })
    expect(sleepMinutesPatch({ bedtime: '', wake_time: '' }, stored, null)).toEqual({ sleep_minutes: null })
    expect(sleepMinutesPatch({ bedtime: '23:00', wake_time: '07:00' }, null, 480)).toEqual({ sleep_minutes: 480 })
  })
})

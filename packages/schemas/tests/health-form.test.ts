import { describe, expect, it } from 'vitest'
import { healthFormSchema, healthFormToPayload, healthToForm, insertSchemas } from '../src'

describe('health form', () => {
  const base = healthToForm(null)
  it('requires both sleep times, and distinct ones', () => {
    expect(healthFormSchema.safeParse({ ...base, bedtime: '23:00' }).success).toBe(false)
    expect(healthFormSchema.safeParse({ ...base, bedtime: '06:00', wake_time: '06:00' }).success).toBe(false)
    expect(healthFormSchema.safeParse({ ...base, bedtime: '23:00', wake_time: '06:30' }).success).toBe(true)
  })
  it('range-checks numbers', () => {
    expect(healthFormSchema.safeParse({ ...base, weight_kg: '10' }).success).toBe(false)
    expect(healthFormSchema.safeParse({ ...base, water_ml: '20001' }).success).toBe(false)
    expect(healthFormSchema.safeParse({ ...base, steps: 'abc' }).success).toBe(false)
  })
  it('water and steps are whole numbers (integer columns refuse 12.5)', () => {
    expect(healthFormSchema.safeParse({ ...base, water_ml: '250.5' }).error?.issues[0].message).toBe('Water: use a whole number')
    expect(healthFormSchema.safeParse({ ...base, steps: '8000.2' }).error?.issues[0].message).toBe('Steps: use a whole number')
    expect(healthFormSchema.safeParse({ ...base, water_ml: '250', steps: '8000' }).success).toBe(true)
    expect(healthFormSchema.safeParse({ ...base, weight_kg: '71.5' }).success).toBe(true) // weight is numeric, decimals fine
  })
  it('maps to a database-valid payload', () => {
    const p = healthFormToPayload(healthFormSchema.parse({ ...base, bedtime: '23:30', wake_time: '06:30', water_ml: '1500', energy_level: '4', weight_kg: '71.5' }))
    expect(p).toMatchObject({ sleep_minutes: 420, water_ml: 1500, energy_level: 4, weight_kg: 71.5, steps: 0 })
    expect(insertSchemas.health_logs.safeParse({ log_date: '2026-11-02', ...p }).success).toBe(true)
    expect(healthFormToPayload(healthFormSchema.parse(base))).toMatchObject({ bedtime: null, sleep_minutes: null, weight_kg: null })
    expect(healthToForm({ bedtime: '23:30:00', water_ml: 10, weight_kg: 70.2 })).toMatchObject({ bedtime: '23:30', water_ml: '10', weight_kg: '70.2' })
  })
})

describe('health form and a sleep logged from a notification', () => {
  const save = (stored: Record<string, unknown>, edit: object) => healthFormToPayload(healthFormSchema.parse({ ...healthToForm(stored), ...edit }), stored)
  it('keeps the stored duration while the times are unchanged', () => {
    expect(save({ sleep_minutes: 450 }, { steps: '4000' })).not.toHaveProperty('sleep_minutes')
    const timed = { bedtime: '23:00:00', wake_time: '07:00:00', sleep_minutes: 450 }
    expect(save(timed, { steps: '4000' })).not.toHaveProperty('sleep_minutes')
    expect(save(timed, { wake_time: '06:00' }).sleep_minutes).toBe(420)
    expect(save(timed, { bedtime: '', wake_time: '' }).sleep_minutes).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { healthSummary } from '@lifetrack/core/health'
import { lastWaterEntry } from '@lifetrack/core/healthTracking'
import { healthFormSchema, healthFormToPayload, healthToForm } from '@lifetrack/schemas'
import { setup } from './helpers'

const TODAY = '2026-11-02'
describe('health flows', () => {
  it('saves a day from the form; saving again updates the same row (one log per day)', async () => {
    const { store, api, tables } = setup()
    await store.load('health_logs')
    const base = healthToForm(null)
    await api.saveHealth(TODAY, healthFormToPayload(healthFormSchema.parse({ ...base, bedtime: '23:30', wake_time: '06:30', water_ml: '500' })))
    await api.saveHealth(TODAY, healthFormToPayload(healthFormSchema.parse({ ...base, bedtime: '23:00', wake_time: '06:30', water_ml: '900', weight_kg: '71' })))
    expect(tables.health_logs).toHaveLength(1)
    expect(tables.health_logs[0]).toMatchObject({ sleep_minutes: 450, water_ml: 900, weight_kg: 71 })
    await store.refetch('health_logs')
    expect(healthSummary(store.peek('health_logs') as any, TODAY).avgSleepMinutes).toBe(450)
  })
  it('saves sleep quality, and sends no quality columns when none are used', async () => {
    const { store, api, tables } = setup()
    await store.load('health_logs')
    const base = healthToForm(null)
    const plain = healthFormToPayload(healthFormSchema.parse({ ...base, water_ml: '100' }))
    expect(Object.keys(plain)).not.toContain('sleep_quality')
    await api.saveHealth(TODAY, healthFormToPayload(healthFormSchema.parse({ ...base, sleep_quality: '4', awakenings: '1', sleep_disturbances: ['Noise'] })))
    expect(tables.health_logs[0]).toMatchObject({ sleep_quality: 4, awakenings: 1, sleep_disturbances: ['Noise'] })
    expect(healthFormSchema.safeParse({ ...base, awakenings: '1.5' }).success).toBe(false)
  })
  it('undo removes the last water entry and keeps the day total in step', async () => {
    const { store, api, tables } = setup()
    await store.load('health_logs')
    await store.load('water_logs')
    await api.logWater(TODAY, 500)
    await api.logWater(TODAY, 150)
    await api.removeWaterLog(lastWaterEntry(store.peek('water_logs') as any, TODAY))
    expect(tables.health_logs[0].water_ml).toBe(500)
    expect(tables.water_logs.map((w: any) => w.amount_ml)).toEqual([500])
  })
  it('water accumulates, never goes below zero, and creates the day if missing', async () => {
    const { store, api, tables } = setup()
    await store.load('health_logs')
    await api.addWater(TODAY, 250)
    await store.refetch('health_logs')
    await api.addWater(TODAY, 500)
    await store.refetch('health_logs')
    expect(tables.health_logs[0].water_ml).toBe(750)
    await api.addWater(TODAY, -250); await store.refetch('health_logs')
    await api.addWater(TODAY, -5000)
    expect(tables.health_logs[0].water_ml).toBe(0)
    expect(tables.health_logs).toHaveLength(1)
  })
})

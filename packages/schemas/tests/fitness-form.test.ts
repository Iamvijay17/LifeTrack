import { describe, expect, it } from 'vitest'
import { blankExercise, blankMeasurement, blankRoutine, blankWorkout, exerciseFormSchema, insertSchemas, measurementFormSchema, measurementFormToPayloads, routineFormSchema, workoutFormSchema, workoutFormToPayload } from '../src'

describe('exercise + routine forms', () => {
  it('validates', () => {
    expect(exerciseFormSchema.safeParse(blankExercise()).success).toBe(false)
    expect(exerciseFormSchema.safeParse({ ...blankExercise(), name: 'Bench' }).success).toBe(true)
    expect(routineFormSchema.safeParse(blankRoutine()).success).toBe(false)
    expect(routineFormSchema.safeParse({ ...blankRoutine(), name: 'Push', exercises: [] }).success).toBe(false)
    const ok = routineFormSchema.parse({ ...blankRoutine(), name: 'Push', exercises: [{ name: 'Bench', sets: '3', reps: '10', weight_kg: '60' }] })
    expect(ok.exercises[0]).toEqual({ name: 'Bench', sets: 3, reps: 10, weight_kg: 60 })
    expect(insertSchemas.routines.safeParse({ name: ok.name, notes: ok.notes, exercises: ok.exercises }).success).toBe(true)
    expect(routineFormSchema.safeParse({ ...blankRoutine(), name: 'x', exercises: [{ name: 'a', sets: 21, reps: 1, weight_kg: 0 }] }).success).toBe(false)
  })
})
describe('workout form', () => {
  it('parses typed numbers, allows blanks, rejects negatives, maps to a DB-valid row', () => {
    const v = workoutFormSchema.parse({ ...blankWorkout('2026-11-02'), duration_minutes: '45', exercises: [{ name: 'Bench', sets: [{ reps: '10', weight: '60.5' }] }] })
    expect(v.exercises[0].sets[0]).toEqual({ reps: 10, weight: 60.5 })
    const row = workoutFormToPayload(v)
    expect(row).toMatchObject({ duration_minutes: 45, cardio_minutes: null, status: 'completed', routine_id: null })
    expect(insertSchemas.workouts.safeParse(row).success).toBe(true)
    expect(workoutFormSchema.safeParse({ ...blankWorkout('2026-11-02'), exercises: [{ name: 'x', sets: [{ reps: '-1', weight: '5' }] }] }).success).toBe(false)
    expect(workoutFormSchema.safeParse({ ...blankWorkout('2026-11-02'), duration_minutes: '2000' }).success).toBe(false)
    expect(workoutFormSchema.safeParse({ ...blankWorkout('2026-11-02'), exercises: [{ name: '', sets: [] }] }).success).toBe(false)
    // integer columns: reps, duration and cardio minutes must be whole numbers, with a message that says so
    const msg = (o: object) => workoutFormSchema.safeParse({ ...blankWorkout('2026-11-02'), ...o }).error?.issues[0].message
    expect(msg({ duration_minutes: '45.5' })).toBe('Duration: use a whole number')
    expect(msg({ cardio_minutes: '20.5' })).toBe('Cardio minutes: use a whole number')
    expect(msg({ exercises: [{ name: 'x', sets: [{ reps: '8.5', weight: '5' }] }] })).toBe('Reps: use a whole number')
    expect(workoutFormSchema.safeParse({ ...blankWorkout('2026-11-02'), exercises: [{ name: 'x', sets: [{ reps: '8', weight: '62.5' }] }] }).success).toBe(true)
    expect(routineFormSchema.safeParse({ ...blankRoutine(), name: 'x', exercises: [{ name: 'a', sets: '2.5', reps: 1, weight_kg: 0 }] }).success).toBe(false)
  })
})
describe('set types and supersets', () => {
  const parse = (exercise: object) => workoutFormSchema.parse({ ...blankWorkout('2026-11-02'), exercises: [{ name: 'Bench', sets: [{ reps: '10', weight: '60' }], ...exercise }] }).exercises[0]
  it('are optional; a tick is only for the rest timer and never leaves the form', () => {
    expect(parse({})).toEqual({ name: 'Bench', sets: [{ reps: 10, weight: 60 }] })
    expect(parse({ superset: 1, sets: [{ reps: '12', weight: '20', type: 'warmup', done: true }] })).toEqual({ name: 'Bench', superset: 1, sets: [{ reps: 12, weight: 20, type: 'warmup' }] })
    expect(() => parse({ sets: [{ reps: 1, weight: 1, type: 'amrap' }] })).toThrow()
  })
  it('a routine keeps its supersets, and one without them is stored as before', () => {
    const exercise = { name: 'Bench', sets: '3', reps: '10', weight_kg: '60' }
    const v = routineFormSchema.parse({ ...blankRoutine(), name: 'Push', exercises: [{ ...exercise, superset: 1 }, { ...exercise, name: 'Row', superset: 1 }, exercise] })
    expect(v.exercises.map((e) => e.superset)).toEqual([1, 1, undefined])
    expect('superset' in v.exercises[2]).toBe(false)
    expect(insertSchemas.routines.safeParse(v).success).toBe(true)
  })
  it('the table takes the four types and a group number', () => {
    const row = { workout_id: '11111111-1111-4111-8111-111111111111', exercise_name: 'Bench' }
    for (const set_type of ['warmup', 'normal', 'drop', 'failure', null]) expect(insertSchemas.exercise_logs.safeParse({ ...row, set_type, superset: 1 }).success).toBe(true)
    expect(insertSchemas.exercise_logs.safeParse({ ...row, set_type: 'amrap' }).success).toBe(false)
    expect(insertSchemas.exercise_logs.safeParse({ ...row, superset: 0 }).success).toBe(false)
  })
})
describe('measurement form', () => {
  const base = blankMeasurement('2026-11-02')
  it('needs at least one value; splits tape measurements from weight', () => {
    expect(() => measurementFormToPayloads(measurementFormSchema.parse(base))).toThrow('Enter at least one measurement.')
    const w = measurementFormToPayloads(measurementFormSchema.parse({ ...base, weight_kg: '71.5' }))
    expect(w).toEqual({ body: null, weight: 71.5, date: '2026-11-02' })
    const t = measurementFormToPayloads(measurementFormSchema.parse({ ...base, waist_cm: '82.5', body_fat_pct: '15' }))
    expect(t.weight).toBeNull()
    expect(t.body).toEqual({ measured_on: '2026-11-02', waist_cm: 82.5, body_fat_pct: 15 }) // only what was filled in: the per-day upsert keeps the rest
    expect(insertSchemas.body_measurements.safeParse(t.body).success).toBe(true)
    expect(measurementFormSchema.safeParse({ ...base, weight_kg: '10' }).success).toBe(false)
  })
})

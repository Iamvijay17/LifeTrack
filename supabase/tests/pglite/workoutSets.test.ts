import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Q } from './helpers'

// 0043: a set's type and its superset, and the function that replaces a workout's sets.
const SQL = readFileSync(new URL('../../migrations/0043_set_types_supersets.sql', import.meta.url), 'utf8')

type Ctx = Awaited<ReturnType<typeof createDb>>
/** A set as an app sends it. An app from before 0043 sends neither `set_type` nor `superset`. */
const set = (exercise_name: string, order_index: number, set_number: number, reps: number, weight_kg: number) => ({ exercise_id: null, exercise_name, order_index, set_number, reps, weight_kg })
const marked = (s: object, set_type: string, superset: number | null = null) => ({ ...s, set_type, superset })
const newWorkout = (ctx: Ctx, who: string) => ctx.asUser(who, (q) => q(`insert into workouts (workout_date, name) values ('2026-12-20', 'Push') returning id`)).then((r) => r.rows[0].id as string)
const replace = (ctx: Ctx, who: string, workout: string, sets: object[], session?: string) =>
  ctx.asUser(who, (q: Q) => q('select * from replace_exercise_logs($1, $2::jsonb)', [workout, JSON.stringify(sets)]), session).then((r) => r.rows)
/** 'Bench 12×20 warmup 1' per stored set, in order. */
const stored = async (ctx: Ctx, workout: string) =>
  (await ctx.q('select * from exercise_logs where workout_id = $1 order by order_index, set_number', [workout])).rows
    .map((s) => [s.exercise_name, `${s.reps}×${Number(s.weight_kg)}`, s.set_type, s.superset].filter((x) => x != null).join(' '))

describe('0043 on a database that already has workouts', () => {
  let ctx: Ctx, user: string, workout: string, deleted: string
  beforeAll(async () => {
    ctx = await createDb('0043')
    user = await ctx.newUser('before-0043@example.com')
    workout = await newWorkout(ctx, user)
    await replace(ctx, user, workout, [set('Bench', 0, 1, 10, 60), set('Bench', 0, 2, 8, 60)])
    await ctx.asUser(user, (q) => q('delete from exercise_logs where set_number = 2'))
    deleted = (await ctx.asUser(user, (q) => q(`select id from audit_events where entity = 'exercise_logs' and operation = 'delete'`))).rows[0].id
  })
  afterAll(async () => { await ctx.db.close() })

  it('before it runs, a new app can edit a workout: the marks are ignored and nothing else is lost', async () => {
    const rows = await replace(ctx, user, workout, [marked(set('Bench', 0, 1, 10, 60), 'warmup', 1), marked(set('Row', 1, 1, 12, 40), 'normal', 1)])
    expect(rows.map((r) => [r.exercise_name, r.reps, 'set_type' in r])).toEqual([['Bench', 10, false], ['Row', 12, false]])
  })
  it('runs twice without harm; every set saved before is a normal one', async () => {
    await ctx.db.exec(SQL)
    await ctx.db.exec(SQL)
    expect(await stored(ctx, workout)).toEqual(['Bench 10×60 normal', 'Row 12×40 normal'])
  })
  it('a set deleted before can still be restored from the audit history', async () => {
    const r = (await ctx.asUser(user, (q) => q('select audit_restore($1, true) as r', [deleted]))).rows[0].r
    expect(r).toMatchObject({ applied: true, mode: 'recreate' })
    expect(await stored(ctx, workout)).toContain('Bench 8×60') // no type: read as normal
  })
})

describe('replace_exercise_logs', () => {
  let ctx: Ctx, user: string, other: string
  beforeAll(async () => {
    ctx = await createDb()
    user = await ctx.newUser('sets@example.com')
    other = await ctx.newUser('other-sets@example.com')
  })
  afterAll(async () => { await ctx.db.close() })

  const BENCH = [set('Bench', 0, 1, 12, 20), set('Bench', 0, 2, 10, 60), set('Bench', 0, 3, 8, 60), set('Bench', 0, 4, 8, 40)]
  const ROW = set('Row', 1, 1, 10, 40)
  const CURL = set('Curl', 2, 1, 15, 10)
  /** Bench (a warm-up, two working sets, a drop set) in a superset with Row, then Curl to failure. */
  const MARKED = [marked(BENCH[0], 'warmup', 1), marked(BENCH[1], 'normal', 1), marked(BENCH[2], 'normal', 1), marked(BENCH[3], 'drop', 1), marked(ROW, 'normal', 1), marked(CURL, 'failure')]
  const workoutWith = async (sets: object[]) => {
    const id = await newWorkout(ctx, user)
    await replace(ctx, user, id, sets)
    return id
  }

  it('stores what a new app sends and returns the rows in order', async () => {
    const id = await newWorkout(ctx, user)
    const rows = await replace(ctx, user, id, [...MARKED].reverse())
    expect(rows.map((r) => [r.exercise_name, r.set_number, r.set_type, r.superset])).toEqual([
      ['Bench', 1, 'warmup', 1], ['Bench', 2, 'normal', 1], ['Bench', 3, 'normal', 1], ['Bench', 4, 'drop', 1], ['Row', 1, 'normal', 1], ['Curl', 1, 'failure', null],
    ])
  })
  it('a new app takes marks away by saying "normal" and no superset', async () => {
    const id = await workoutWith(MARKED)
    await replace(ctx, user, id, [marked(BENCH[0], 'normal'), marked(ROW, 'normal')])
    expect(await stored(ctx, id)).toEqual(['Bench 12×20 normal', 'Row 10×40 normal'])
  })

  const { reps: _r, ...noReps } = BENCH[0]
  it.each<[string, object[], string[]]>([
    ['changes no set', [...BENCH, ROW, CURL], ['Bench 12×20 warmup 1', 'Bench 10×60 normal 1', 'Bench 8×60 normal 1', 'Bench 8×40 drop 1', 'Row 10×40 normal 1', 'Curl 15×10 failure']],
    ['corrects reps and weights', [{ ...BENCH[0], reps: 15, weight_kg: 25 }, BENCH[1], { ...BENCH[2], weight_kg: 62.5 }, { ...BENCH[3], reps: 6 }, ROW, { ...CURL, reps: 12 }],
      ['Bench 15×25 warmup 1', 'Bench 10×60 normal 1', 'Bench 8×62.5 normal 1', 'Bench 6×40 drop 1', 'Row 10×40 normal 1', 'Curl 12×10 failure']],
    ['adds sets: they are normal, in the superset of their exercise', [...BENCH, set('Bench', 0, 5, 8, 40), ROW, set('Row', 1, 2, 10, 40), CURL],
      ['Bench 12×20 warmup 1', 'Bench 10×60 normal 1', 'Bench 8×60 normal 1', 'Bench 8×40 drop 1', 'Bench 8×40 normal 1', 'Row 10×40 normal 1', 'Row 10×40 normal 1', 'Curl 15×10 failure']],
    ['takes the warm-up out: no working set becomes one', [set('Bench', 0, 1, 10, 60), set('Bench', 0, 2, 8, 60), set('Bench', 0, 3, 8, 40), ROW, CURL],
      ['Bench 10×60 normal 1', 'Bench 8×60 normal 1', 'Bench 8×40 drop 1', 'Row 10×40 normal 1', 'Curl 15×10 failure']],
    ['takes one set out and corrects another', [set('Bench', 0, 1, 12, 20), set('Bench', 0, 2, 9, 60), set('Bench', 0, 3, 8, 40), ROW, CURL],
      ['Bench 12×20 warmup 1', 'Bench 9×60 normal 1', 'Bench 8×40 drop 1', 'Row 10×40 normal 1', 'Curl 15×10 failure']],
    ['takes an exercise out and adds one', [set('Row', 0, 1, 10, 40), set('Curl', 1, 1, 15, 10), set('Dip', 2, 1, 12, 0)], ['Row 10×40 normal 1', 'Curl 15×10 failure', 'Dip 12×0 normal']],
    ['leaves a value out', [noReps], ['Bench 0×20 normal 1']],
    ['takes every set out', [], []],
  ])('an app from before 0043 keeps the marks when it %s', async (_, sent, expected) => {
    const id = await workoutWith(MARKED)
    await replace(ctx, user, id, sent)
    expect(await stored(ctx, id)).toEqual(expected)
  })
  it('an older app shows an exercise done twice as one: each set keeps its own mark', async () => {
    const id = await workoutWith([marked(set('Bench', 0, 1, 10, 0), 'warmup', 1), marked(set('Row', 1, 1, 10, 40), 'normal', 1), marked(set('Bench', 2, 1, 10, 0), 'failure')])
    await replace(ctx, user, id, [set('Bench', 0, 1, 10, 0), set('Bench', 0, 2, 10, 0), set('Row', 1, 1, 10, 40)])
    expect(await stored(ctx, id)).toEqual(['Bench 10×0 warmup 1', 'Bench 10×0 failure 1', 'Row 10×40 normal 1'])
  })

  it('one refused set leaves the old ones in place', async () => {
    const id = await workoutWith(MARKED)
    expect(await ctx.fails(replace(ctx, user, id, [marked(ROW, 'normal'), marked(CURL, 'amrap')]))).toMatch(/set_type/)
    expect(await ctx.fails(replace(ctx, user, id, [marked(ROW, 'normal', 0)]))).toMatch(/superset/)
    expect(await stored(ctx, id)).toHaveLength(6)
  })
  it('refuses another person\'s workout and an anonymous call', async () => {
    const id = await workoutWith(MARKED)
    expect(await ctx.fails(replace(ctx, other, id, []))).toMatch(/workout not found/)
    expect(await ctx.fails(ctx.asAnon((q) => q(`select * from replace_exercise_logs($1, '[]')`, [id])))).toMatch(/permission denied/)
    expect(await stored(ctx, id)).toHaveLength(6)
  })
  it('the Fitness module lock closes it for a session that has not entered the PIN', async () => {
    const id = await workoutWith(MARKED)
    const [open, locked] = [await ctx.newSession(user, 60), await ctx.newSession(user, 60)]
    await ctx.asUser(user, (q) => q(`select set_pin('4827')`), open)
    await ctx.asUser(user, (q) => q(`select set_lock_modules('modules', array['fitness'])`), open)
    expect(await ctx.fails(replace(ctx, user, id, [], locked))).toMatch(/workout not found/)
    expect(await stored(ctx, id)).toHaveLength(6)
    expect(await replace(ctx, user, id, MARKED, open)).toHaveLength(6)
  })
})

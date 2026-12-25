import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api'
import { createMemorySupabase } from '../src/testing/memorySupabase'
import { createSupabaseAdapter } from '../src/supabaseAdapter'
import { toAppError } from '../src/errors'
import { withSchemaValidation } from '../src/validatingAdapter'
import { setUserId } from '../src/session'
import { insertSchemas, updateSchemas } from '@lifetrack/schemas'

const A = '11111111-1111-4111-8111-111111111111'
const TODAY = '2026-11-02'

/** Minimal cache/mutation store over an adapter (the contract createApi needs): writes patch the cache from confirmed responses. */
function makeStore(adapter) {
  const cache = new Map()
  const rows = (t) => cache.get(t) ?? []
  const merge = (t, incoming) => { const cur = [...rows(t)]; for (const r of incoming) { const i = cur.findIndex((x) => x.id === r.id); if (i >= 0) cur[i] = r; else cur.push(r) } cache.set(t, cur) }
  const drop = (t, ids) => cache.set(t, rows(t).filter((r) => !ids.includes(r.id)))
  const one = (input, out) => (Array.isArray(input) ? out : out[0])
  return {
    peek: rows,
    load: async (t) => { if (!cache.has(t)) cache.set(t, await adapter.list(t)) },
    refetch: async (t) => { cache.set(t, await adapter.list(t)) },
    insert: async (t, input) => { const out = await adapter.insert(t, Array.isArray(input) ? input : [input]); merge(t, out); return one(input, out) },
    update: async (t, id, patch) => { const r = await adapter.update(t, id, patch); merge(t, [r]); return r },
    upsert: async (t, input, o) => { const out = await adapter.upsert(t, Array.isArray(input) ? input : [input], o); merge(t, out); return one(input, out) },
    rpc: (fn, args) => adapter.rpc(fn, args),
    patch: (t, incoming) => merge(t, incoming),
    patchGroup: (t, dropFn, incoming) => cache.set(t, [...rows(t).filter((r) => !dropFn(r)), ...incoming]),
    remove: async (t, id) => { await adapter.remove(t, id); drop(t, [id]) },
    removeMany: async (t, ids) => { await adapter.removeMany(t, ids); drop(t, ids) },
  }
}
let client, store, api, adapter
beforeEach(() => {
  client = createMemorySupabase(); setUserId(A)
  // Every write is also validated against the shared schemas, so these tests fail if an operation sends a column the table does not have.
  adapter = withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas })
  store = makeStore(adapter); api = createApi(store)
})
const db = (t) => client.dump(t)

describe('tasks', () => {
  it('recurring tasks need a due date and get a series id; one-off tasks do not', async () => {
    expect(() => api.createTask({ title: 'x', recurrence: 'daily' })).toThrow('Recurring tasks need a due date.')
    const r = await api.createTask({ title: 'daily', recurrence: 'daily', due_date: TODAY })
    expect(r.series_id).toBeTruthy()
    expect((await api.createTask({ title: 'once', due_date: TODAY })).series_id).toBeNull()
  })
  it('from a form, saved again under the same id because the answer got lost, it is one task, as it was saved last', async () => {
    const task = { id: '22222222-2222-4222-8222-222222222222', title: 'Rent', recurrence: 'monthly', due_date: TODAY }
    await api.createTask(task)
    await api.createTask({ ...task, title: 'Pay rent' })
    expect(db('tasks').map((t) => [t.id, t.title, !!t.series_id])).toEqual([[task.id, 'Pay rent', true]])
  })
  it('status changes stamp started_at / completed_at and reopening clears completed_at', async () => {
    const t = await api.createTask({ title: 'x', due_date: TODAY })
    const started = await api.setTaskStatus(t, 'in_progress', TODAY)
    expect(started.started_at).toBeTruthy()
    const done = await api.setTaskStatus(started, 'done', TODAY)
    expect(done.completed_at).toBeTruthy()
    expect(done.started_at).toBe(started.started_at) // keeps the original start
    expect((await api.setTaskStatus(done, 'pending', TODAY)).completed_at).toBeNull()
  })
  it('the next occurrence is a copy of the task as it is now, not as an old screen still shows it', async () => {
    const t = await api.createTask({ title: 'Old title', due_date: TODAY, recurrence: 'daily' })
    await client.from('tasks').update({ title: 'New title', due_date: '2026-11-08', recurrence: 'weekly' }).eq('id', t.id).select() // on another device
    await api.setTaskStatus(t, 'done', TODAY)
    expect(client.dump('tasks').filter((r) => r.status === 'pending')).toMatchObject([{ title: 'New title', due_date: '2026-11-15', recurrence: 'weekly' }])
  })
  it('completing a recurring task creates the next occurrence, once; re-completing does not duplicate it', async () => {
    const t = await api.createTask({ title: 'daily', recurrence: 'daily', due_date: TODAY })
    await api.setTaskStatus(t, 'done', TODAY)
    expect(db('tasks').map((x) => x.due_date).sort()).toEqual(['2026-11-02', '2026-11-03'])
    await api.setTaskStatus({ ...t, status: 'pending' }, 'done', TODAY) // another device already created it → 23505 is tolerated
    expect(db('tasks')).toHaveLength(2)
  })
  it('re-completing a recurring task does not even try to create the next occurrence when it is already known', async () => {
    const t = await api.createTask({ title: 'daily', recurrence: 'daily', due_date: TODAY })
    await api.setTaskStatus(t, 'done', TODAY)
    const spy = vi.spyOn(store, 'insert')
    await api.setTaskStatus({ ...t, status: 'pending' }, 'done', TODAY)
    expect(spy).not.toHaveBeenCalled()
  })
  it('an occurrence another device created that this one has not loaded yet is refused by the database and tolerated', async () => {
    const t = await api.createTask({ title: 'daily', recurrence: 'daily', due_date: TODAY })
    const { id, created_at, updated_at, ...rest } = t
    await adapter.insert('tasks', [{ ...rest, due_date: '2026-11-03', status: 'pending' }]) // another device, behind this one's back
    await api.setTaskStatus(t, 'done', TODAY)
    expect(db('tasks')).toHaveLength(2)
  })
  it('a late completion skips occurrences already in the past, and respects recurrence_until', async () => {
    const late = await api.createTask({ title: 'daily', recurrence: 'daily', due_date: '2026-10-25' })
    await api.setTaskStatus(late, 'done', TODAY)
    expect(db('tasks').map((x) => x.due_date).sort()).toEqual(['2026-10-25', '2026-11-02'])
    const bounded = await api.createTask({ title: 'ends', recurrence: 'daily', due_date: '2026-12-01', recurrence_until: '2026-12-01' })
    await api.setTaskStatus(bounded, 'done', '2026-12-01')
    expect(db('tasks').filter((x) => x.title === 'ends')).toHaveLength(1)
    const w = await api.createTask({ title: 'weekdays', recurrence: 'weekdays', due_date: '2026-11-06' }) // Friday
    await api.setTaskStatus(w, 'done', '2026-11-06')
    expect(db('tasks').filter((x) => x.title === 'weekdays').map((x) => x.due_date).sort()).toEqual(['2026-11-06', '2026-11-09']) // Monday
  })
  it('a monthly series on the 31st comes back to the 31st after a short month', async () => {
    const jan = await api.createTask({ title: 'rent', recurrence: 'monthly', due_date: '2027-01-31' })
    await api.setTaskStatus(jan, 'done', '2027-01-31')
    const feb = store.peek('tasks').find((x) => x.due_date === '2027-02-28')
    expect(feb.series_id).toBe(jan.series_id)
    await api.setTaskStatus(feb, 'done', '2027-02-28')
    expect(db('tasks').map((x) => x.due_date).sort()).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
  })
  it('the anchor day comes from the earliest occurrence of the SAME series only, and a task without a series or a date still works', async () => {
    const feb = await api.createTask({ title: 'rent', recurrence: 'monthly', due_date: '2027-02-28' }) // cut short by February
    store.patch('tasks', [
      { id: 'old', title: 'rent', series_id: feb.series_id, due_date: '2027-01-31', status: 'done' }, // the series started on the 31st
      { id: 'other', title: 'gym', series_id: 'another-series', due_date: '2026-12-05', status: 'done' }, // another series, earlier: ignored
      { id: 'undated', title: 'rent', series_id: feb.series_id, due_date: null, status: 'done' }, // no date: ignored
    ])
    await api.setTaskStatus(feb, 'done', '2027-02-28')
    expect(db('tasks').filter((x) => x.title === 'rent').map((x) => x.due_date).sort()).toEqual(['2027-02-28', '2027-03-31']) // back on the 31st
    const legacy = (await store.insert('tasks', [{ title: 'legacy', recurrence: 'monthly', due_date: '2027-01-31', series_id: null }]))[0]
    await api.setTaskStatus(legacy, 'done', '2027-01-31')
    expect(db('tasks').filter((x) => x.title === 'legacy').map((x) => x.due_date).sort()).toEqual(['2027-01-31', '2027-02-28'])
    const undated = (await store.insert('tasks', [{ title: 'someday', recurrence: 'monthly', series_id: null }]))[0]
    await api.setTaskStatus(undated, 'done', TODAY)
    expect(db('tasks').filter((x) => x.title === 'someday')).toHaveLength(1) // nothing to repeat from
  })
  it('saveRow creates a row without an entity and updates the given one', async () => {
    const created = await api.saveRow('notes', null, { title: 'Draft', body: 'one' })
    expect(db('notes')).toHaveLength(1)
    await api.saveRow('notes', created, { body: 'two' })
    expect(db('notes')).toHaveLength(1)
    expect(db('notes')[0]).toMatchObject({ id: created.id, title: 'Draft', body: 'two' })
  })
  it('a non-recurring or already-done task does not spawn anything', async () => {
    const t = await api.createTask({ title: 'once', due_date: TODAY })
    const done = await api.setTaskStatus(t, 'done', TODAY)
    await api.setTaskStatus(done, 'done', TODAY)
    expect(db('tasks')).toHaveLength(1)
  })
})

describe('habits', () => {
  it('check in, change, and clear: always one log per habit and day', async () => {
    const [h] = await store.insert('habits', [{ name: 'Read' }])
    await store.load('habit_logs')
    expect(await api.setHabitStatus(h.id, TODAY, null)).toBeNull() // clearing nothing is fine
    await api.setHabitStatus(h.id, TODAY, 'done'); await api.setHabitStatus(h.id, TODAY, 'done'); await api.setHabitStatus(h.id, TODAY, 'skipped')
    expect(db('habit_logs')).toHaveLength(1)
    expect(db('habit_logs')[0].status).toBe('skipped')
    await api.setHabitStatus(h.id, TODAY, null)
    expect(db('habit_logs')).toHaveLength(0)
  })
})

describe('study timer', () => {
  it('one running timer; stop caps minutes at the real elapsed time; discard never counts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-02T10:00:00Z'))
    await store.load('study_sessions')
    const s = await api.startStudy({ goal_id: null, topic_id: null }, TODAY)
    await expect(api.startStudy({}, TODAY)).rejects.toThrow('A study timer is already running.')
    vi.setSystemTime(new Date('2026-11-02T10:20:00Z'))
    const done = await api.stopStudy(s, { minutes: 999, problems_solved: 2, notes: 'ch1' })
    expect(done).toMatchObject({ status: 'completed', duration_seconds: 1200, problems_solved: 2 })
    const again = await api.startStudy({}, TODAY)
    const lowered = await api.stopStudy(again, { minutes: 5 }) // can correct a forgotten timer downwards
    expect(lowered.duration_seconds).toBe(0) // asked for 5 min but no time has elapsed since start, so it is capped at 0
    const third = await api.startStudy({}, TODAY)
    expect((await api.discardStudy(third)).status).toBe('discarded')
    vi.useRealTimers()
  })
  it('a second device starting a timer is refused by the database and told why', async () => {
    await api.startStudy({}, TODAY)
    const otherDevice = makeStore(withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas }))
    const e = await createApi(otherDevice).startStudy({}, TODAY).catch((x) => x) // its cache is empty, so only the database can stop it
    expect(e.code).toBe('23505')
    expect(e.message).toMatch(/already running/)
  })
})

describe('workouts', () => {
  const w = { workout_date: TODAY, name: 'Push', kind: 'strength', status: 'completed' }
  const sets = [{ exercise_name: 'Bench', exercise_id: null, order_index: 0, set_number: 1, reps: 10, weight_kg: 60 }]
  it('saves workout and sets together; edit stores new sets before removing the old ones', async () => {
    const created = await api.saveWorkout(w, sets, undefined)
    expect(db('exercise_logs')).toHaveLength(1)
    await store.load('exercise_logs')
    await api.saveWorkout({ ...w, name: 'Push v2' }, [{ ...sets[0], reps: 5 }, { ...sets[0], set_number: 2, reps: 4 }], created)
    expect(db('workouts')[0].name).toBe('Push v2')
    expect(db('exercise_logs').map((s) => s.reps).sort()).toEqual([4, 5])
  })
  it('never leaves a half-saved workout: failing sets roll the workout back', async () => {
    await expect(api.saveWorkout(w, [{ ...sets[0], reps: -1 }], undefined)).rejects.toThrow(/Invalid insert payload/)
    expect(db('workouts')).toHaveLength(0)
  })
  describe('saved again under the same id, because an answer got lost', () => {
    const ID = '22222222-2222-4222-8222-222222222222'
    const noAnswer = () => toAppError(new TypeError('Network request failed'))
    /** The next insert into the table is done, but nobody hears of it. */
    const loseAnswer = (table) => {
      const insert = adapter.insert
      const spy = vi.spyOn(adapter, 'insert').mockImplementation(async (t, rows) => {
        const out = await insert(t, rows)
        if (t !== table) return out
        spy.mockRestore()
        throw noAnswer()
      })
    }
    it('the answer about the workout: it is one workout, with the sets as they were saved last', async () => {
      loseAnswer('workouts')
      await expect(api.saveWorkout(w, sets, undefined, ID)).rejects.toThrow(/reach the server/)
      expect(db('workouts')).toHaveLength(1) // it did arrive, without its sets
      await api.saveWorkout({ ...w, name: 'Push v2' }, [{ ...sets[0], reps: 8 }], undefined, ID)
      expect(db('workouts').map((x) => [x.id, x.name])).toEqual([[ID, 'Push v2']])
      expect(db('exercise_logs').map((s) => [s.workout_id, s.reps])).toEqual([[ID, 8]])
    })
    it('the answer about its sets, and the workout could not be taken back either: it is one workout, each set once', async () => {
      loseAnswer('exercise_logs')
      vi.spyOn(adapter, 'remove').mockRejectedValueOnce(noAnswer())
      await expect(api.saveWorkout(w, sets, undefined, ID)).rejects.toThrow(/reach the server/)
      expect(db('exercise_logs')).toHaveLength(1) // both did arrive
      await api.saveWorkout(w, sets, undefined, ID)
      expect(db('workouts')).toHaveLength(1)
      expect(db('exercise_logs')).toHaveLength(1)
    })
  })
  describe('set types and supersets', () => {
    const bench = { ...sets[0], set_type: 'warmup', superset: 1 }
    const row = { ...sets[0], exercise_name: 'Row', order_index: 1, superset: 1 }
    /** What was sent to exercise_logs, without the id of the workout. */
    const sent = (spy) => spy.mock.calls.filter(([t]) => t === 'exercise_logs').flatMap(([, rows]) => rows.map(({ workout_id: _id, ...r }) => r))
    /** The database before migration 0043: PostgREST refuses the two columns, and the old function ignores them. */
    const before0043 = () => {
      const strip = ({ set_type: _t, superset: _s, ...r }) => r
      const old = {
        ...adapter,
        list: async (t) => (await adapter.list(t)).map(strip),
        insert: async (t, rows) => {
          const column = t === 'exercise_logs' && ['set_type', 'superset'].find((c) => rows.some((r) => c in r))
          if (column) throw toAppError({ code: 'PGRST204', message: `Could not find the '${column}' column of 'exercise_logs' in the schema cache` })
          return (await adapter.insert(t, rows)).map(strip)
        },
        rpc: async (fn, args) => (await adapter.rpc(fn, { ...args, p_sets: args.p_sets.map(strip) })).map(strip),
      }
      store = makeStore(old); api = createApi(store)
    }

    it('stores them; every row then names both columns (a missing key in a bulk insert would be stored as null)', async () => {
      const spy = vi.spyOn(adapter, 'insert')
      await api.saveWorkout(w, [bench, row, { ...sets[0], order_index: 2, set_type: 'failure' }], undefined)
      expect(sent(spy)).toEqual([bench, { ...row, set_type: 'normal' }, { ...sets[0], order_index: 2, set_type: 'failure', superset: null }])
      expect(db('exercise_logs').map((s) => [s.set_type, s.superset])).toEqual([['warmup', 1], ['normal', 1], ['failure', null]])
    })
    it('a workout with nothing marked does not name the columns, also when it is copied from stored sets', async () => {
      const spy = vi.spyOn(adapter, 'insert')
      await api.saveWorkout(w, [{ ...sets[0], set_type: 'normal', superset: null }], undefined)
      expect(sent(spy)).toEqual(sets)
    })
    it('an edit always sends the type, so the database can tell it from an older app', async () => {
      const created = await api.saveWorkout(w, [bench, row], undefined)
      const spy = vi.spyOn(adapter, 'rpc')
      await api.saveWorkout(w, sets, created)
      expect(spy.mock.calls[0][1].p_sets).toEqual([{ ...sets[0], set_type: 'normal', superset: null }])
      expect(db('exercise_logs').map((s) => [s.set_type, s.superset])).toEqual([['normal', null]])
    })

    it('without migration 0043 an ordinary workout is saved and edited as always', async () => {
      before0043()
      const created = await api.saveWorkout(w, sets, undefined)
      expect(db('exercise_logs')).toHaveLength(1)
      await store.load('exercise_logs')
      await api.saveWorkout({ ...w, name: 'Push v2' }, [{ ...sets[0], reps: 7 }], created)
      expect(db('workouts')[0].name).toBe('Push v2')
      expect(store.peek('exercise_logs').map((s) => s.reps)).toEqual([7])
    })
    it.each([['a set type', { ...sets[0], set_type: 'drop' }], ['a superset', { ...sets[0], superset: 1 }]])('without migration 0043 %s on a new workout says what to run and leaves nothing half saved', async (_, set) => {
      before0043()
      const e = await api.saveWorkout(w, [set], undefined).catch((x) => x)
      expect(e.message).toMatch(/^Set types and supersets could not be saved.*0043_set_types_supersets\.sql.*To save the workout without them/)
      expect(db('workouts')).toHaveLength(0)
    })
    it('without migration 0043 an edit keeps the sets and says that the marks are not in it', async () => {
      before0043()
      const created = await api.saveWorkout(w, sets, undefined)
      await store.load('exercise_logs')
      const e = await api.saveWorkout({ ...w, name: 'Push v2' }, [{ ...sets[0], reps: 7, set_type: 'warmup' }], created).catch((x) => x)
      expect(e.message).toMatch(/saved without.*0043_set_types_supersets\.sql/)
      expect(db('workouts')[0].name).toBe('Push v2')
      expect(store.peek('exercise_logs').map((s) => s.reps)).toEqual([7])
    })
  })
  it('a workout without sets is fine (cardio)', async () => {
    await api.saveWorkout({ ...w, kind: 'cardio', cardio_minutes: 30 }, [], undefined)
    expect(db('workouts')).toHaveLength(1)
    expect(db('exercise_logs')).toHaveLength(0)
  })
})

describe('study timer across devices', () => {
  it('a timer started on another device (not yet in this cache) gives a clear message and refreshes the cache', async () => {
    await store.load('study_sessions') // cache is empty ...
    await createApi(makeStore(createSupabaseAdapter(client))).startStudy({}, TODAY) // ... because "another device" writes straight to the database
    expect(store.peek('study_sessions')).toHaveLength(0)
    await expect(api.startStudy({}, TODAY)).rejects.toThrow(/already running.*another device/i)
    expect(store.peek('study_sessions')).toHaveLength(1) // the running timer is now visible
    expect(db('study_sessions')).toHaveLength(1)
  })
})

describe('nutrition', () => {
  it('logWater writes an entry AND raises the day total in health_logs; removeWaterLog takes exactly that amount back', async () => {
    await store.load('health_logs'); await store.load('water_logs')
    const a = await api.logWater(TODAY, 250, '09:00')
    const b = await api.logWater(TODAY, 500)
    expect(db('water_logs').map((w) => w.amount_ml)).toEqual([250, 500])
    expect(db('health_logs')[0].water_ml).toBe(750)
    expect(store.peek('health_logs')[0].water_ml).toBe(750) // the cache shows the new total without a reload
    const after = await api.removeWaterLog(b)
    expect(after.water_ml).toBe(250)
    expect(db('water_logs')).toHaveLength(1)
    expect(store.peek('water_logs').map((w) => w.id)).toEqual([a.id])
    expect(store.peek('health_logs')[0].water_ml).toBe(250)
  })
  it('refuses amounts the database would refuse, before calling it', async () => {
    for (const ml of [0, -250, 5001, 2.5, NaN]) await expect(api.logWater(TODAY, ml)).rejects.toThrow(/between 1 and 5000/)
    expect(db('water_logs')).toHaveLength(0)
  })
  it('water that was typed into Sleep & Health stays when an entry is removed', async () => {
    await api.saveHealth(TODAY, { water_ml: 1000 })
    const e = await api.logWater(TODAY, 250)
    expect(db('health_logs')[0].water_ml).toBe(1250)
    await api.removeWaterLog(e)
    expect(db('health_logs')[0].water_ml).toBe(1000)
  })
  it('targets: one row per user, empty goals are stored as null, and the water goal goes to user_settings', async () => {
    await store.insert('user_settings', { water_goal_ml: 3000 }).catch(() => {})
    await api.saveNutritionGoals({ calorie_goal: 1800, protein_goal_g: null, water_goal_ml: 2500 })
    await api.saveNutritionGoals({ calorie_goal: 2000, protein_goal_g: 80, water_goal_ml: 2500 })
    expect(db('nutrition_settings')).toHaveLength(1)
    expect(db('nutrition_settings')[0]).toMatchObject({ calorie_goal: 2000, protein_goal_g: 80, carbs_goal_g: null })
    expect(db('user_settings').find((r) => r.user_id === A).water_goal_ml).toBe(2500)
  })
  it('copied budgets never replace one that another device has set for the month', async () => {
    await store.load('budgets')
    const row = (category, amount_paise) => ({ month: '2026-12-01', category, amount_paise })
    await adapter.insert('budgets', [row('Food', 800000)]) // another device; this one has not heard of it
    await api.copyBudgets([row('Food', 500000), row('Travel', 200000)])
    const amounts = (rows) => Object.fromEntries(rows.map((b) => [b.category, b.amount_paise]))
    expect(amounts(db('budgets'))).toEqual({ Food: 800000, Travel: 200000 })
    expect(amounts(store.peek('budgets'))).toEqual({ Food: 800000, Travel: 200000 })
  })
  it('targets saved from a form: only the changed ones are sent, and the water goal only when it was changed', async () => {
    await api.saveNutritionGoals({ calorie_goal: 1800, protein_goal_g: 80, water_goal_ml: 2500 })
    const before = { calorie_goal: 1800, protein_goal_g: 70, water_goal_ml: 3000 } // as the form was filled, before the two were changed elsewhere
    await api.saveNutritionGoals({ ...before, calorie_goal: 2000 }, before)
    expect(db('nutrition_settings')[0]).toMatchObject({ calorie_goal: 2000, protein_goal_g: 80 })
    expect(db('user_settings').find((r) => r.user_id === A).water_goal_ml).toBe(2500)
    expect(await api.saveNutritionGoals(before, before)).toBeNull()
    await api.saveNutritionGoals({ ...before, water_goal_ml: null }, before)
    expect(db('nutrition_settings')[0].calorie_goal).toBe(2000)
    expect(db('user_settings').find((r) => r.user_id === A).water_goal_ml).toBe(0)
  })
  it('editing a starter food saves ONE copy per user, however many times (or from how many devices) it is saved', async () => {
    await store.load('foods')
    const base = { name: 'Idli', kcal: 60, category: 'Tiffin' }
    const first = await api.saveFoodCopy('idli', base)
    const again = await api.saveFoodCopy('idli', { ...base, kcal: 65 })
    expect(again.id).toBe(first.id)
    expect(db('foods')).toHaveLength(1)
    expect(db('foods')[0]).toMatchObject({ base_key: 'idli', kcal: 65 })
    // another device that has not seen the copy yet: its insert collides on (user, base_key) and falls back to updating the existing one
    await adapter.remove('foods', first.id); await store.refetch('foods')
    const stale = makeStore(adapter); const staleApi = createApi(stale); await stale.load('foods') // this device sees no copy yet
    await api.saveFoodCopy('idli', { ...base, kcal: 70 }) // meanwhile the first device writes one
    const raced = await staleApi.saveFoodCopy('idli', { ...base, kcal: 75 })
    expect(db('foods')).toHaveLength(1)
    expect(raced.kcal).toBe(75)
  })
  it('a logged entry keeps its nutrition when the food it came from is deleted', async () => {
    const [food] = await store.insert('foods', [{ name: 'Mom sambar', kcal: 70 }])
    const [entry] = await store.insert('food_logs', [{ log_date: TODAY, meal_type: 'lunch', name: 'Mom sambar', food_id: food.id, kcal: 140, quantity: 2 }])
    await api.deleteFood(food)
    expect(db('foods')).toHaveLength(0)
    expect(db('food_logs')[0]).toMatchObject({ id: entry.id, kcal: 140 })
  })
})

describe('health, water, jobs, goals, focus', () => {
  it('saveHealth is one row per day; addWater accumulates and never goes below zero', async () => {
    await store.load('health_logs')
    await api.saveHealth(TODAY, { steps: 100 })
    await api.saveHealth(TODAY, { steps: 5000 })
    expect(db('health_logs')).toHaveLength(1)
    await api.addWater(TODAY, 250); await api.addWater(TODAY, 500)
    expect(db('health_logs')[0].water_ml).toBe(750)
    await api.addWater(TODAY, -5000)
    expect(db('health_logs')[0].water_ml).toBe(0)
    await api.addWater('2026-11-03', 100) // a new day creates its own row
    expect(db('health_logs')).toHaveLength(2)
  })
  it('saveHealth with the form as it was filled sends only what was changed, and a day without a log still gets one', async () => {
    await store.load('health_logs')
    const empty = { bedtime: null, wake_time: null, sleep_minutes: null, water_ml: 0, weight_kg: null, notes: '' }
    await api.saveHealth(TODAY, empty, empty)
    expect(db('health_logs')).toHaveLength(1)
    const upsert = vi.spyOn(adapter, 'upsert')
    expect(await api.saveHealth(TODAY, empty, empty)).toBeNull()
    expect(upsert).not.toHaveBeenCalled()
    await adapter.update('health_logs', db('health_logs')[0].id, { water_ml: 900, notes: 'From the phone' }) // another device
    await api.saveHealth(TODAY, { ...empty, bedtime: '23:00', wake_time: '07:00', sleep_minutes: 480 }, { ...empty, wake_time: '07:00' })
    expect(upsert).toHaveBeenCalledWith('health_logs', [{ log_date: TODAY, bedtime: '23:00', wake_time: '07:00', sleep_minutes: 480 }], expect.anything())
    expect(db('health_logs')[0]).toMatchObject({ water_ml: 900, notes: 'From the phone', sleep_minutes: 480 })
    upsert.mockRestore()
  })
  it('moving an application to Applied stamps the date once and records history', async () => {
    const [a] = await store.insert('job_applications', [{ company: 'Acme', job_title: 'Dev' }])
    await api.setApplicationStatus(a, 'applied', TODAY)
    await api.setApplicationStatus(db('job_applications')[0], 'interview', '2026-11-09')
    await api.setApplicationStatus(db('job_applications')[0], 'applied', '2026-11-15')
    expect(db('job_applications')[0].applied_date).toBe(TODAY)
    expect(db('application_history').map((h) => h.to_status)).toEqual(['interested', 'applied', 'interview', 'applied'])
  })
  it('goal status stamps and clears completed_at; milestones toggle', async () => {
    const [g] = await store.insert('goals', [{ title: 'Ship', period: 'monthly' }])
    const done = await api.setGoalStatus(g, 'completed')
    expect(done.completed_at).toBeTruthy()
    expect((await api.setGoalStatus(done, 'active')).completed_at).toBeNull()
    const [m] = await store.insert('milestones', [{ goal_id: g.id, title: 'Design' }])
    const on = await api.toggleMilestone(m)
    expect(on).toMatchObject({ done: true }); expect(on.completed_at).toBeTruthy()
    expect(await api.toggleMilestone(on)).toMatchObject({ done: false, completed_at: null })
  })
  it('focus blocks: sub-minute accidents are dropped, runaway seconds capped, label trimmed', async () => {
    const base = { plannedMinutes: 25, completed: true, date: TODAY }
    expect(await api.recordFocus({ ...base, actualSeconds: 10, completed: false })).toBeNull()
    await api.recordFocus({ ...base, actualSeconds: 99999, label: 'x'.repeat(300) })
    expect(db('focus_sessions')).toHaveLength(1)
    expect(db('focus_sessions')[0]).toMatchObject({ actual_seconds: 1505, completed: true })
    expect(db('focus_sessions')[0].label).toHaveLength(120)
    await api.recordFocus({ ...base, actualSeconds: 10 }) // a completed block is kept even if short
    expect(db('focus_sessions')).toHaveLength(2)
  })
  it('a focus block keeps the time it was started, and trying again does not save it twice', async () => {
    const block = { id: '00000000-0000-4000-8000-0000000000f1', plannedMinutes: 25, actualSeconds: 1500, completed: true, date: TODAY, startedAt: Date.parse('2026-11-01T03:30:00Z') }
    await api.recordFocus(block)
    expect(db('focus_sessions')[0]).toMatchObject({ id: block.id, started_at: '2026-11-01T03:30:00.000Z' })
    expect(await api.recordFocus(block)).toMatchObject({ id: block.id }) // the first try had arrived, only its answer was lost
    expect(db('focus_sessions')).toHaveLength(1)
  })
})

describe('recurring transactions', () => {
  const RULE = { type: 'expense', amount_paise: 2500000, category: 'Bills', payment_method: 'UPI', note: 'Rent', frequency: 'monthly', anchor_day: 1, next_date: '2026-11-01' }
  /** A second device: same database, its own cache. */
  const device = () => { const s = makeStore(adapter); return { store: s, api: createApi(s) } }
  const posted = () => db('transactions').map((t) => t.txn_date).sort()

  it('posts each occurrence once, dated on the day it fell due, and advances the rule', async () => {
    await store.insert('recurring_rules', { ...RULE, next_date: '2026-09-01' })
    expect(await api.postDueRecurring(TODAY)).toBe(3)
    expect(posted()).toEqual(['2026-09-01', '2026-10-01', '2026-11-01'])
    expect(db('transactions')[0]).toMatchObject({ type: 'expense', amount_paise: 2500000, category: 'Bills', payment_method: 'UPI', note: 'Rent', recurring_rule_id: db('recurring_rules')[0].id, recurring_date: '2026-09-01' })
    expect(db('recurring_rules')[0]).toMatchObject({ next_date: '2026-12-01', active: true })
    expect(await api.postDueRecurring(TODAY)).toBe(0)
    expect(db('transactions')).toHaveLength(3)
  })
  it('two devices open at the same moment post it once', async () => {
    await store.insert('recurring_rules', RULE)
    const a = device(), b = device()
    const counts = await Promise.all([a.api.postDueRecurring(TODAY), b.api.postDueRecurring(TODAY)])
    expect(counts.reduce((x, y) => x + y, 0)).toBe(1)
    expect(posted()).toEqual(['2026-11-01'])
    expect(db('recurring_rules')[0].next_date).toBe('2026-12-01')
  })
  it('a device with an old copy of the rule cannot post it twice', async () => {
    await store.insert('recurring_rules', RULE)
    const stale = device()
    await stale.store.load('recurring_rules')
    await api.postDueRecurring(TODAY)
    expect(stale.store.peek('recurring_rules')[0].next_date).toBe('2026-11-01') // still believes it is due
    expect(await stale.api.postDueRecurring(TODAY)).toBe(0)
    expect(posted()).toEqual(['2026-11-01'])
  })
  it('the unique index alone stops a double post, even if the re-read returned old data', async () => {
    const [r] = await store.insert('recurring_rules', [RULE])
    const racing = device()
    await racing.store.load('recurring_rules')
    racing.store.refetch = async () => {} // both devices read before either wrote: the re-read can't save this one
    await api.postDueRecurring(TODAY)
    expect(await racing.api.postDueRecurring(TODAY)).toBe(0)
    expect(posted()).toEqual(['2026-11-01'])
    expect(db('recurring_rules').find((x) => x.id === r.id).next_date).toBe('2026-12-01')
  })
  it('a run that died after posting but before advancing repeats safely', async () => {
    const [r] = await store.insert('recurring_rules', [{ ...RULE, next_date: '2026-10-01' }])
    await store.insert('transactions', { type: 'expense', amount_paise: 2500000, txn_date: '2026-10-01', recurring_rule_id: r.id, recurring_date: '2026-10-01' })
    expect(await api.postDueRecurring(TODAY)).toBe(1) // only November; October already exists
    expect(posted()).toEqual(['2026-10-01', '2026-11-01'])
    expect(db('recurring_rules')[0].next_date).toBe('2026-12-01')
  })
  it('a failed write leaves the rule due, so the next run finishes the job', async () => {
    await store.insert('recurring_rules', { ...RULE, next_date: '2026-10-01' })
    const insert = store.insert
    let calls = 0
    store.insert = async (...a) => { if (++calls === 2) throw Object.assign(new Error('offline'), { isNetwork: true }); return insert(...a) }
    await expect(api.postDueRecurring(TODAY)).rejects.toThrow('offline')
    store.insert = insert
    expect(db('recurring_rules')[0].next_date).toBe('2026-10-01')
    expect(await api.postDueRecurring(TODAY)).toBe(1)
    expect(posted()).toEqual(['2026-10-01', '2026-11-01'])
  })
  it('deleting a posted transaction does not bring it back', async () => {
    await store.insert('recurring_rules', RULE)
    await api.postDueRecurring(TODAY)
    await store.remove('transactions', db('transactions')[0].id)
    expect(await api.postDueRecurring(TODAY)).toBe(0)
    expect(db('transactions')).toEqual([])
  })
  it('a device waking from sleep re-reads its rules, so it cannot bring back a transaction deleted meanwhile', async () => {
    await store.insert('recurring_rules', RULE)
    const asleep = device()
    await asleep.store.load('recurring_rules')
    await api.postDueRecurring(TODAY)
    await store.remove('transactions', db('transactions')[0].id)
    expect(await asleep.api.postDueRecurring(TODAY)).toBe(0)
    expect(db('transactions')).toEqual([])
  })
  it('moving a posted transaction to another day does not free its occurrence', async () => {
    const [r] = await store.insert('recurring_rules', [RULE])
    await api.postDueRecurring(TODAY)
    await store.update('transactions', db('transactions')[0].id, { txn_date: '2026-11-02' })
    await store.update('recurring_rules', r.id, { next_date: '2026-11-01' }) // e.g. a stale edit form writes the old date back
    expect(await api.postDueRecurring(TODAY)).toBe(0)
    expect(posted()).toEqual(['2026-11-02'])
    expect(db('recurring_rules')[0].next_date).toBe('2026-12-01')
  })
  it('a rule another device just deleted is skipped; the other rules still post', async () => {
    await store.insert('recurring_rules', [RULE, { ...RULE, note: 'Netflix' }])
    const insert = store.insert
    store.insert = async (t, row) => { if (row.note === 'Rent') throw Object.assign(new Error('gone'), { code: '23503' }); return insert(t, row) }
    expect(await api.postDueRecurring(TODAY)).toBe(1)
    store.insert = insert
    expect(db('transactions').map((t) => t.note)).toEqual(['Netflix'])
  })
  describe('marking a bill as paid', () => {
    const AHEAD = { ...RULE, next_date: '2026-11-08', anchor_day: 8 }
    const rule1 = () => db('recurring_rules')[0]
    it('records the coming charge once, today, and the poster then leaves it alone on its due date', async () => {
      const [r] = await store.insert('recurring_rules', [AHEAD])
      expect(await api.payRecurring(r, TODAY)).toMatchObject({ posted: true, rule: { next_date: '2026-12-08' } })
      expect(db('transactions')).toMatchObject([{ amount_paise: 2500000, txn_date: TODAY, recurring_date: '2026-11-08', recurring_rule_id: r.id }])
      expect(await api.postDueRecurring('2026-11-08')).toBe(0)
      expect(await api.postDueRecurring('2026-12-08')).toBe(1) // the next one still posts by itself
      expect(db('transactions')).toHaveLength(2)
    })
    it('two devices marking it at the same moment add one transaction', async () => {
      const [r] = await store.insert('recurring_rules', [AHEAD])
      const a = device(), b = device()
      const out = await Promise.all([a.api.payRecurring(r, TODAY), b.api.payRecurring(r, TODAY)])
      expect(out.map((x) => x.posted).sort()).toEqual([false, true])
      expect(db('transactions')).toHaveLength(1)
      expect(rule1().next_date).toBe('2026-12-08')
    })
    it('racing the automatic poster on another device adds one transaction', async () => {
      const [r] = await store.insert('recurring_rules', [RULE])
      const other = device()
      const [paid, n] = await Promise.all([api.payRecurring(r, TODAY), other.api.postDueRecurring(TODAY)])
      expect(Number(paid.posted) + n).toBe(1)
      expect(db('transactions')).toHaveLength(1)
      expect(rule1().next_date).toBe('2026-12-01')
    })
    it('a device showing an old copy adds nothing: the charge it meant is already recorded', async () => {
      const [r] = await store.insert('recurring_rules', [RULE])
      await api.postDueRecurring(TODAY)
      expect(await device().api.payRecurring(r, TODAY)).toMatchObject({ posted: false, rule: { next_date: '2026-12-01' } })
      expect(db('transactions')).toHaveLength(1)
    })
    it('the unique index alone stops a double payment when the re-read returned old data, and the rule still moves on', async () => {
      const [r] = await store.insert('recurring_rules', [AHEAD])
      await store.insert('transactions', { type: 'expense', amount_paise: 1, txn_date: TODAY, recurring_rule_id: r.id, recurring_date: '2026-11-08' })
      expect(await api.payRecurring(r, TODAY)).toMatchObject({ posted: false })
      expect(db('transactions')).toHaveLength(1)
      expect(rule1().next_date).toBe('2026-12-08')
    })
    it('refuses a charge that is too far off, a paused bill and a deleted one', async () => {
      const [far, off, gone] = await store.insert('recurring_rules', [{ ...RULE, next_date: '2026-12-01' }, { ...AHEAD, active: false }, AHEAD])
      await expect(api.payRecurring(far, TODAY)).rejects.toThrow('cannot be marked as paid yet')
      await expect(api.payRecurring(off, TODAY)).rejects.toThrow('cannot be marked as paid yet')
      await device().store.remove('recurring_rules', gone.id)
      await expect(api.payRecurring(gone, TODAY)).rejects.toThrow('deleted on another device')
      expect(db('transactions')).toEqual([])
    })
    it('the last payment before the end date finishes the bill', async () => {
      const [r] = await store.insert('recurring_rules', [{ ...AHEAD, end_date: '2026-11-30' }])
      await api.payRecurring(r, TODAY)
      expect(rule1()).toMatchObject({ active: false, next_date: '2026-12-08' })
    })
    it('a cancelled bill posts nothing and can be restarted', async () => {
      const [r] = await store.insert('recurring_rules', [AHEAD])
      const ended = await api.cancelRecurringRule(r, TODAY)
      expect(ended).toMatchObject({ active: false, end_date: TODAY })
      expect(await api.postDueRecurring('2027-06-01')).toBe(0)
      expect(await api.restartRecurringRule(ended, TODAY)).toMatchObject({ active: true, end_date: null, next_date: '2026-11-08' })
      expect(await api.postDueRecurring('2026-11-08')).toBe(1)
    })
  })
  it('paused rules wait; resuming skips what fell due during the pause', async () => {
    const [r] = await store.insert('recurring_rules', [{ ...RULE, next_date: '2026-10-01' }])
    const paused = await api.toggleRecurringRule(r, TODAY)
    expect(paused.active).toBe(false)
    expect(await api.postDueRecurring(TODAY)).toBe(0)
    expect(await api.toggleRecurringRule(paused, TODAY)).toMatchObject({ active: true, next_date: '2026-12-01' })
    expect(await api.postDueRecurring(TODAY)).toBe(0)
    expect(db('transactions')).toEqual([])
  })
  it('a rule stops at its end date and switches off', async () => {
    await store.insert('recurring_rules', { ...RULE, next_date: '2026-09-01', end_date: '2026-10-15' })
    expect(await api.postDueRecurring(TODAY)).toBe(2)
    expect(db('recurring_rules')[0]).toMatchObject({ next_date: '2026-11-01', active: false })
  })
  it('deleting a rule keeps the transactions it posted, and stops new ones', async () => {
    const [r] = await store.insert('recurring_rules', [RULE])
    await api.postDueRecurring(TODAY)
    await store.remove('recurring_rules', r.id)
    expect(db('transactions')).toHaveLength(1)
    expect(db('transactions')[0]).toMatchObject({ recurring_rule_id: null, recurring_date: '2026-11-01' })
    expect(await api.postDueRecurring('2026-12-01')).toBe(0)
  })
  it('editing a posted transaction or duplicating it never touches the link', async () => {
    await store.insert('recurring_rules', RULE)
    await api.postDueRecurring(TODAY)
    const [t] = db('transactions')
    await store.update('transactions', t.id, { amount_paise: 2600000 })
    expect(db('transactions')[0]).toMatchObject({ amount_paise: 2600000, recurring_date: '2026-11-01' })
    await store.insert('transactions', { type: t.type, amount_paise: t.amount_paise, txn_date: t.txn_date }) // what Duplicate sends
    expect(db('transactions')).toHaveLength(2)
  })
})

describe('defaults, reminders, notifications, finance', () => {
  it('seedDefaults adds topics and exercises once and marks the account seeded', async () => {
    await api.seedDefaults()
    const topics = db('learning_topics').length, ex = db('exercises').length
    expect(topics).toBeGreaterThan(10); expect(ex).toBeGreaterThan(10)
    expect(db('user_settings')[0].defaults_seeded).toBe(true)
    await api.seedDefaults() // idempotent
    expect(db('learning_topics')).toHaveLength(topics); expect(db('exercises')).toHaveLength(ex)
    expect(db('user_settings')).toHaveLength(1)
  })
  it('due reminders become one notification each (deduped), honour preferences, and always advance', async () => {
    await store.insert('reminders', [
      { kind: 'task', title: 'Pay rent', remind_date: TODAY, remind_time: '09:00' },
      { kind: 'bill', title: 'Bill (muted)', remind_date: TODAY, remind_time: '09:00' },
      { kind: 'habit', title: 'Daily', remind_date: '2026-11-01', remind_time: '09:00', repeat: 'daily' },
      { kind: 'task', title: 'Later', remind_date: TODAY, remind_time: '18:00' },
    ])
    const n = await api.fireDueReminders(TODAY, '10:00', { bill: false })
    expect(n).toBe(2)
    expect(db('notifications').map((x) => x.title).sort()).toEqual(['Daily', 'Pay rent'])
    expect(db('notifications').find((x) => x.title === 'Pay rent')).toMatchObject({ link: '/planner', dedupe_key: expect.stringMatching(/^reminder:.+:2026-11-02$/) })
    const byTitle = Object.fromEntries(db('reminders').map((r) => [r.title, r]))
    expect(byTitle['Pay rent']).toMatchObject({ active: false, last_fired_on: TODAY })
    expect(byTitle['Bill (muted)'].active).toBe(false) // muted but still advanced
    expect(byTitle.Daily).toMatchObject({ active: true, remind_date: '2026-11-03' })
    expect(byTitle.Later.active).toBe(true)
    expect(await api.fireDueReminders(TODAY, '10:00', { bill: false })).toBe(0) // nothing left to fire
  })
  it('a notification the other device already created (same dedupe key) is tolerated', async () => {
    const [r] = await store.insert('reminders', [{ kind: 'task', title: 'Pay rent', remind_date: TODAY, remind_time: '09:00' }])
    await store.insert('notifications', [{ title: 'Pay rent', kind: 'task', dedupe_key: `reminder:${r.id}:${TODAY}` }])
    expect(await api.fireDueReminders(TODAY, '10:00', {})).toBe(0)
    expect(db('reminders')[0].active).toBe(false)
  })
  it('reminders toggle (resuming re-arms them); notifications read / read-all / clear-read', async () => {
    const [r] = await store.insert('reminders', [{ title: 'x', remind_date: TODAY, remind_time: '09:00', active: false, last_fired_on: TODAY }])
    expect(await api.toggleReminder(r)).toMatchObject({ active: true, last_fired_on: null })
    expect(await api.toggleReminder(db('reminders')[0])).toMatchObject({ active: false })
    await store.insert('notifications', [{ title: 'a' }, { title: 'b' }, { title: 'c' }])
    const [a] = store.peek('notifications')
    const read = await api.markNotificationRead(a)
    expect(read.read_at).toBeTruthy()
    expect(await api.markNotificationRead(read)).toBe(read) // already read: no write
    expect(await api.markAllRead()).toBe(2)
    expect(await api.clearReadNotifications()).toBe(3)
    expect(db('notifications')).toHaveLength(0)
    expect(await api.clearReadNotifications()).toBe(0)
  })
  it('month budget is one overall row per month; savings funds add up and reject bad amounts', async () => {
    await store.load('budgets')
    await api.setMonthBudget('2026-11-01', 3000000); await api.setMonthBudget('2026-11-01', 2500000)
    expect(db('budgets')).toHaveLength(1)
    expect(db('budgets')[0]).toMatchObject({ category: '', amount_paise: 2500000 })
    const [g] = await store.insert('savings_goals', [{ name: 'Fund', target_paise: 1000000, saved_paise: 10000 }])
    await api.addSavingsFunds(g, 25000); await api.addSavingsFunds(g, 5000)
    expect(db('savings_goals')[0].saved_paise).toBe(40000)
    for (const bad of [0, -5, 12.5, NaN]) await expect(api.addSavingsFunds(g, bad)).rejects.toThrow('Enter an amount greater than 0.')
  })
})

describe('saving a journal entry (saveJournal)', () => {
  const day = '2026-11-02'
  const blank = { mood: null, content: '', wins: '' }
  it('sends only what differs from the entry as it was shown, and nothing when nothing does', async () => {
    await store.load('journal_entries')
    await api.saveJournal(day, blank, { ...blank, content: 'Calm' })
    const [row] = db('journal_entries')
    await adapter.update('journal_entries', row.id, { content: 'Calm, then rain' }) // another device
    const before = { mood: null, content: 'Calm', wins: '' }
    await api.saveJournal(day, before, { ...before, mood: 4 })
    expect(db('journal_entries')).toHaveLength(1)
    expect(db('journal_entries')[0]).toMatchObject({ entry_date: day, mood: 4, content: 'Calm, then rain' })
    const upsert = vi.spyOn(adapter, 'upsert')
    expect(await api.saveJournal(day, before, before)).toBeNull()
    expect(upsert).not.toHaveBeenCalled()
    upsert.mockRestore()
  })
})

describe('saving an edit form (saveEdit)', () => {
  const task = { title: 'A', category: 'Personal', priority: 'medium', due_date: '2026-11-02' }
  it('sends only what changed since the form was filled, not what differs from the row by now', async () => {
    const row = await api.createTask(task)
    await adapter.update('tasks', row.id, { due_date: '2026-11-20' }) // another device
    await store.refetch('tasks')
    await api.saveEdit('tasks', { row, before: row }, { ...task, title: 'B' })
    expect(db('tasks')[0]).toMatchObject({ title: 'B', due_date: '2026-11-20' })
  })
  it('sends nothing when nothing was changed', async () => {
    const row = await api.createTask(task)
    const update = vi.spyOn(adapter, 'update')
    expect(await api.saveEdit('tasks', { row, before: row }, task)).toBe(row)
    expect(update).not.toHaveBeenCalled()
  })
  it("a food you already have your own copy of gets only the change; a first copy gets everything", async () => {
    const food = { name: 'Idli', category: 'South Indian', serving_label: '1 idli', kcal: 58, notes: '' }
    const copy = await api.saveFoodCopy('idli', { ...food, kcal: 60 }, food)
    expect(copy).toMatchObject({ name: 'Idli', kcal: 60, base_key: 'idli' })
    await adapter.update('foods', copy.id, { notes: 'from the phone' })
    await api.saveFoodCopy('idli', { ...food, kcal: 60, name: 'My idli' }, { ...food, kcal: 60 })
    expect(db('foods')).toHaveLength(1)
    expect(db('foods')[0]).toMatchObject({ name: 'My idli', kcal: 60, notes: 'from the phone' })
  })
})

describe('adding a record from a form (addRow)', () => {
  const ID = '22222222-2222-4222-8222-222222222222'
  const goal = { name: 'Bike', target_paise: 5000000 }
  it('saved again under the same id, because the answer got lost, it is one row, as it was saved last', async () => {
    await api.addRow('savings_goals', ID, goal)
    const update = vi.spyOn(store, 'update')
    expect(await api.addRow('savings_goals', ID, { ...goal, name: 'Red bike' })).toMatchObject({ id: ID, name: 'Red bike' })
    expect(db('savings_goals').map((g) => g.name)).toEqual(['Red bike'])
    expect(update).toHaveBeenCalledTimes(1)
  })
  it('refused because of another record (a nap at the same time, added on another device): it says so, and that one stays as it is', async () => {
    const nap = { log_date: TODAY, kind: 'nap', start_time: '13:00', end_time: '13:30', duration_minutes: 30 }
    await adapter.insert('sleep_sessions', [nap])
    await expect(api.addRow('sleep_sessions', ID, { ...nap, end_time: '14:00', duration_minutes: 60 })).rejects.toThrow('That record already exists.')
    expect(db('sleep_sessions').map((s) => s.end_time)).toEqual(['13:30'])
  })
  it('any other refusal is told, and nothing is updated', async () => {
    vi.spyOn(store, 'insert').mockRejectedValue(toAppError({ code: '23514', message: 'check' }))
    const update = vi.spyOn(store, 'update')
    await expect(api.addRow('savings_goals', ID, goal)).rejects.toThrow('One of the values is not allowed.')
    expect(update).not.toHaveBeenCalled()
  })
})

describe('adding to a total again, because the answer got lost', () => {
  const unreachable = () => toAppError(new TypeError('Failed to fetch'))
  /** The next database function is run, and nobody hears of it. */
  const loseTheAnswer = () => {
    const { rpc } = adapter
    vi.spyOn(adapter, 'rpc').mockImplementationOnce(async (...args) => { await rpc(...args); throw unreachable() })
  }
  const NOT_REACHED = "Can't reach the server"
  const water = () => ({ drinks: db('water_logs').length, total: db('health_logs')[0]?.water_ml })
  beforeEach(() => Promise.all(['water_logs', 'health_logs', 'savings_goals'].map((t) => store.load(t))))

  it('a drink that had arrived is found and not added a second time; the one after that is another', async () => {
    loseTheAnswer()
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    expect(await api.logWater(TODAY, 250, '09:01')).toMatchObject({ amount_ml: 250, log_time: '09:00' })
    expect(water()).toEqual({ drinks: 1, total: 250 })
    expect(store.peek('health_logs')[0].water_ml).toBe(250) // on the screen too
    await api.logWater(TODAY, 250, '09:02')
    expect(water()).toEqual({ drinks: 2, total: 500 })
  })
  it('a drink that had not arrived is added', async () => {
    vi.spyOn(adapter, 'rpc').mockRejectedValueOnce(unreachable())
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    await api.logWater(TODAY, 250, '09:01')
    expect(water()).toEqual({ drinks: 1, total: 250 })
  })
  it('the same amount is another drink once the screen shows the first, and so is another amount', async () => {
    loseTheAnswer()
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    await api.logWater(TODAY, 500, '09:01') // the refresh after it brings the first one
    await store.refetch('water_logs')
    await api.logWater(TODAY, 250, '09:01')
    expect(water()).toEqual({ drinks: 3, total: 1000 })
  })
  it('a drink that was logged on another device meanwhile is not taken for it', async () => {
    vi.spyOn(adapter, 'rpc').mockRejectedValueOnce(unreachable())
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    await adapter.rpc('log_water', { p_date: TODAY, p_ml: 250, p_time: '09:01' })
    await api.logWater(TODAY, 250, '09:01')
    expect(water()).toEqual({ drinks: 2, total: 500 })
  })
  it('the same with only the total of a day, as while Nutrition is locked', async () => {
    await api.addWater(TODAY, 100)
    loseTheAnswer()
    await expect(api.addWater(TODAY, 250)).rejects.toThrow(NOT_REACHED)
    expect((await api.addWater(TODAY, 250)).water_ml).toBe(350)
    expect((await api.addWater(TODAY, 250)).water_ml).toBe(600)
    loseTheAnswer()
    await expect(api.addWater(TODAY, -5000)).rejects.toThrow(NOT_REACHED) // it stops at 0
    expect((await api.addWater(TODAY, -5000)).water_ml).toBe(0)
  })
  it('money for a savings goal is added once, also when another device has added some since the form was opened', async () => {
    const [shown] = await store.insert('savings_goals', [{ name: 'Bike', target_paise: 1000000, saved_paise: 10000 }])
    await adapter.rpc('add_savings', { p_goal: shown.id, p_paise: 3000 })
    await store.refetch('savings_goals')
    loseTheAnswer()
    await expect(api.addSavingsFunds(shown, 50000)).rejects.toThrow(NOT_REACHED)
    expect((await api.addSavingsFunds(shown, 50000)).saved_paise).toBe(63000)
    // The form is opened again, with what is saved by now: the same amount is meant once more.
    expect((await api.addSavingsFunds(store.peek('savings_goals')[0], 50000)).saved_paise).toBe(113000)
    expect(db('savings_goals')[0].saved_paise).toBe(113000)
  })
  it.each([
    ['the refresh fails', () => vi.spyOn(store, 'refetch').mockRejectedValueOnce(unreachable())],
    ['the refresh ends with the error, as on the web', () => vi.spyOn(store, 'refetch').mockResolvedValueOnce(unreachable())],
  ])('nothing is added while it cannot be looked for (%s)', async (_how, fail) => {
    loseTheAnswer()
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    fail()
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    await api.logWater(TODAY, 250, '09:01')
    expect(water()).toEqual({ drinks: 1, total: 250 })
  })
  it('some minutes later it is another one, whatever became of the first', async () => {
    loseTheAnswer()
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow(NOT_REACHED)
    const later = Date.now() + 6 * 60_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    try { await api.logWater(TODAY, 250, '09:06') } finally { vi.mocked(Date.now).mockRestore() }
    expect(water()).toEqual({ drinks: 2, total: 500 })
  })
  it('a refusal is an answer: nothing is looked for', async () => {
    const refetch = vi.spyOn(store, 'refetch')
    vi.spyOn(adapter, 'rpc').mockRejectedValueOnce(toAppError({ code: '42501', message: 'permission denied' }))
    await expect(api.logWater(TODAY, 250, '09:00')).rejects.toThrow()
    await api.logWater(TODAY, 250, '09:00')
    expect(refetch).not.toHaveBeenCalled()
    expect(water()).toEqual({ drinks: 1, total: 250 })
  })
})

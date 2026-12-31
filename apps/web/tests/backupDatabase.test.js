// The proof that a backup brings every record back, on the real migrations (see realDatabase.js): what is in the file, that every column of every table
// survives the way out and back, and what happens when something goes wrong on the way.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ALL_TABLES, linkOptional, LINKS, NOT_IN_BACKUP, TABLES, uniqueKey, UNIQUES } from '@lifetrack/constants/schema'
import { rowSchemas } from '@lifetrack/schemas'
import * as store from '@/hooks/store'
import { postDueRecurring, seedDefaults } from '@/services/api'
import {
  analyzeBackup,
  assertUnlocked,
  backupText,
  buildExport,
  importBackup,
  makeBackup,
  MAX_BACKUP_BYTES,
  parseBackup,
} from '@/services/backup'
import { otherId } from '@/services/restorePlan'
import { unfinishedRestore } from '@/services/restoreMarker'
import { setUserId } from '@/services/session'
import * as sync from '@/sync'
import { fullAccount, ids } from './fullAccount'
import { createDatabase, lostConnection, MAX_ROWS } from './realDatabase'

const now = vi.hoisted(() => ({ person: null }))
vi.mock('@/services/db', () => ({ db: new Proxy({}, { get: (_t, k) => now.person.db[k] }), isDevMode: false }))
vi.mock('@/services/security', () => ({ security: new Proxy({}, { get: (_t, k) => now.person.security[k] }) }))

const LONG = 240_000
const PHOTO = 'data:image/png;base64,iVBORw0KGgo='
let database
const people = []
beforeAll(async () => {
  database = await createDatabase()
}, LONG)
afterAll(() => database.close())
const gone = (person) => database.sql('delete from auth.users where id = $1', [person.id])
afterEach(async () => {
  vi.restoreAllMocks()
  database.wire.intercept = null
  localStorage.clear()
  for (const p of people.splice(0)) await gone(p)
})

const signIn = (person) => {
  now.person = person
  setUserId(person.id)
  store.resetStore()
  return person
}
const newPerson = async () => {
  const person = await database.signUp()
  people.push(person)
  return signIn(person)
}
/** Somebody who has something in every table. */
const fullPerson = async (account = fullAccount()) => {
  const person = await newPerson()
  for (const t of ALL_TABLES)
    for (const row of account[t])
      if (t === 'user_settings') await person.db.upsert(t, [row], { onConflict: 'user_id' })
      else await person.db.insert(t, [row])
  await person.db.update('profiles', person.id, { avatar: PHOTO })
  // The database noted "created as interview" by itself; this person's history starts with the application.
  await database.sql(`delete from application_history where user_id = $1 and note = ''`, [person.id])
  return person
}
const everything = (person) => database.rowsOf(person, ALL_TABLES)
const exported = async () => backupText(await buildExport())
const restore = (text) => importBackup(parseBackup(text), undefined, { pauses: [1, 1] })
const eraseAll = async (person) => {
  for (const t of [...TABLES].reverse()) {
    const own = (await person.db.list(t)).map((r) => r.id)
    if (own.length) await person.db.removeMany(t, own)
  }
}
/** The rows as they must look in another account: its owner, and the ids they have there. updated_at is the database's own business. */
const asIn = (person, tables, idOf = (id) => id) => {
  const text = JSON.stringify(tables).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, idOf)
  const out = JSON.parse(text)
  for (const t of ALL_TABLES) {
    for (const r of out[t]) {
      r.user_id = person.id
      delete r.updated_at
    }
    out[t].sort((a, b) => (a.id < b.id ? -1 : 1))
  }
  return out
}
const plain = (person, tables) => asIn(person, tables)

describe('every table and column is in the file', () => {
  // Tables that hold nothing of a person: the same for everybody, or numbers about the server.
  const SHARED = [
    'announcements',
    'app_errors',
    'db_perf_snapshots',
    'experiments',
    'feature_flag_envs',
    'feature_flag_history',
    'feature_flags',
    'job_runs',
    'mcp_clients',
    'mcp_server_status',
    'platform_controls',
    'query_stats',
    'rate_windows',
    'request_metrics',
  ]
  it('every table of the database is in the backup, on the list of what is left out on purpose, or shared', async () => {
    const rows = await database.sql(`select table_name as t, bool_or(column_name = 'user_id') as own from information_schema.columns
                                      where table_schema = 'public' and table_name in (select tablename from pg_tables where schemaname = 'public') group by 1`)
    const left = NOT_IN_BACKUP.flatMap((g) => g.tables)
    expect([...ALL_TABLES, ...left, ...SHARED].sort()).toEqual(rows.map((r) => r.t).sort())
    expect(rows.filter((r) => r.own && SHARED.includes(r.t))).toEqual([])
  })

  it('every column is known, and filled with something else than its default in the account these tests use', async () => {
    const person = await fullPerson()
    const have = await everything(person)
    const defaults = await database.sql(
      `select table_name as t, column_name as c, column_default as d from information_schema.columns where table_schema = 'public'`,
    )
    const empty = []
    for (const { t, c, d } of defaults.filter((x) => ALL_TABLES.includes(x.t))) {
      expect(rowSchemas[t].shape, `${t}.${c}`).toHaveProperty(c)
      const usual = d && !/now\(\)|gen_random_uuid|auth\.uid/.test(d) ? (await database.sql(`select to_json(${d}) as v`))[0].v : null
      if (have[t].every((r) => r[c] == null || JSON.stringify(r[c]) === JSON.stringify(usual))) empty.push(`${t}.${c}`)
    }
    expect(empty, 'fill these in tests/fullAccount.js').toEqual([])
  })

  it('every link between the tables is known, and parents come first', async () => {
    const rows = await database.sql(
      `select c.conrelid::regclass::text as t, a.attname as col, c.confrelid::regclass::text as parent, not a.attnotnull as optional
         from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey) where c.contype = 'f'`,
    )
    const real = rows.filter((r) => ALL_TABLES.includes(r.t.replace('public.', '')) && r.col !== 'user_id')
    const text = (t, col, parent, optional) => `${t}.${col} -> ${parent}${optional ? '?' : ''}`
    expect(
      Object.entries(LINKS)
        .flatMap(([t, l]) => Object.entries(l).map(([col, p]) => text(t, col, p, linkOptional(t, col))))
        .sort(),
    ).toEqual(real.map((r) => text(r.t, r.col, r.parent, r.optional)).sort())
    for (const r of real) expect(TABLES.indexOf(r.parent), `${r.parent} before ${r.t}`).toBeLessThan(TABLES.indexOf(r.t))
  })

  it('every unique index is known', async () => {
    const rows = await database.sql(
      `select i.indrelid::regclass::text as t, count(*)::int as n from pg_index i join pg_class c on c.oid = i.indrelid
        where i.indisunique and not i.indisprimary and c.relnamespace = 'public'::regnamespace group by 1`,
    )
    const real = rows.filter((r) => ALL_TABLES.includes(r.t)).map((r) => `${r.t}: ${r.n}`)
    expect(
      Object.entries(UNIQUES)
        .map(([t, u]) => `${t}: ${u.length}`)
        .sort(),
    ).toEqual(real.sort())
    const have = await everything(await fullPerson())
    for (const [t, list] of Object.entries(UNIQUES))
      for (const u of list.filter((x) => t !== 'task_reschedules' && !x.state))
        expect(
          have[t].some((r) => uniqueKey(u, r)),
          t,
        ).toBe(true)
  })
})

describe('one full row per table', () => {
  it('comes back the same after everything was erased, and a second restore changes nothing', async () => {
    const person = await fullPerson()
    const before = await everything(person)
    const file = await exported()
    await eraseAll(person)
    await person.db.update('profiles', person.id, { avatar: null })
    expect(await restore(file)).toEqual([])
    const after = await everything(person)
    expect(plain(person, after)).toEqual(plain(person, before))
    expect((await person.db.get('profiles', person.id)).avatar).toBe(PHOTO)

    database.requests.length = 0
    expect(await restore(file)).toEqual([])
    expect(await everything(person)).toEqual(after) // also updated_at
    expect(database.requests.filter((r) => !['GET', 'HEAD'].includes(r.method) && !r.name.startsWith('rpc/'))).toEqual([])
  })

  it.each([
    ['an empty account', false],
    ['an account that already has its default topics and exercises', true],
  ])(
    'comes back in %s, next to the account it came from',
    async (_name, seeded) => {
      const old = await fullPerson()
      const before = await everything(old)
      const file = await exported()
      const person = await newPerson()
      if (seeded) await seedDefaults()
      const mine = await everything(person)
      expect(await restore(file)).toEqual([])
      const after = await everything(person)

      // Where the account already had the record (its settings, the topic "React", the exercise "Bench Press"), that one is used, and links lead to it.
      const own = new Map([[before.user_settings[0].id, mine.user_settings[0].id]])
      for (const [t, name] of [
        ['learning_topics', 'React'],
        ['exercises', 'Bench Press'],
      ]) {
        const has = mine[t].find((r) => r.name === name)
        if (has) own.set(before[t].find((r) => r.name === name).id, has.id)
      }
      expect(own.size).toBe(seeded ? 3 : 1)
      const known = new Set(Object.values(before).flatMap((rows) => rows.map((r) => r.id)))
      const expected = asIn(person, before, (id) => own.get(id) ?? (known.has(id) ? otherId(person.id, id) : id))
      const got = plain(person, after)
      for (const t of ['learning_topics', 'exercises']) {
        const there = new Set(expected[t].map((r) => r.id))
        expect(got[t].filter((r) => !there.has(r.id))).toHaveLength(mine[t].filter((r) => !there.has(r.id)).length)
        got[t] = got[t].filter((r) => there.has(r.id))
      }
      expect(got).toEqual(expected)
      expect(await everything(old)).toEqual(before)

      await restore(file)
      expect(await everything(person)).toEqual(after)
    },
    LONG,
  )

  it('sets what was changed since back to the backup, brings back what was deleted, and keeps what was added', async () => {
    const person = await fullPerson()
    const before = await everything(person)
    const file = await exported()
    await person.db.update('notes', before.notes[0].id, { title: 'Changed', goal_id: null })
    await person.db.remove('habits', ids.habit) // its logs and pauses go with it
    const [added] = await person.db.insert('tasks', [{ title: 'New since' }])
    const plan = await analyzeBackup(parseBackup(file))
    expect(plan.find((p) => p.table === 'notes')).toMatchObject({ fresh: 0, changed: 1, same: 0 })
    expect(plan.find((p) => p.table === 'habit_logs')).toMatchObject({ fresh: 1 })
    expect(await restore(file)).toEqual([])
    const after = await everything(person)
    expect(after.tasks.map((t) => t.id)).toContain(added.id)
    after.tasks = after.tasks.filter((t) => t.id !== added.id)
    expect(plain(person, after)).toEqual(plain(person, before))
  })
})

describe('a record the account has under another id', () => {
  // The record of the file was deleted, and the same thing is there again: made by hand, by a sync or by a rule.
  it.each([
    ['life_map_links', (r) => r],
    ['calendar_events', ({ goal_id: _g, topic_id: _t, application_id: _a, routine_id: _r, ...r }) => ({ ...r, title: 'Renamed' })],
    ['sleep_sessions', (r) => ({ ...r, start_time: '14:01' })],
    ['tasks', (r) => r],
    ['transactions', (r) => r],
    ['time_categories', (r) => ({ ...r, name: ` ${r.name.toUpperCase()}` })],
    ['notifications', (r) => r],
  ])('is used instead of doubled: %s', async (table, change) => {
    const person = await fullPerson()
    const before = await everything(person)
    const file = await exported()
    const [{ id, user_id: _u, ...row }] = before[table]
    if (table === 'time_categories') await person.db.remove('time_entries', before.time_entries[0].id)
    await person.db.remove(table, id)
    const [again] = await person.db.insert(table, [change(row)])
    expect(await restore(file)).toEqual([])
    expect(plain(person, await everything(person))).toEqual(asIn(person, before, (x) => (x === id ? again.id : x)))
  })

  it('swapped names and a name that moved to another record lose nothing', async () => {
    const person = await fullPerson()
    const file = await exported()
    const [a, b] = await person.db.list('learning_topics')
    await person.db.update('learning_topics', a.id, { name: 'x' })
    await person.db.update('learning_topics', b.id, { name: a.name, group_name: a.group_name })
    expect(await restore(file)).toEqual([])
    const names = (await person.db.list('learning_topics')).map((t) => t.name).sort()
    expect(names).toEqual([a.name, b.name, 'x'].sort())
    const goal = await person.db.get('goals', ids.goal)
    expect((await person.db.get('learning_topics', goal.topic_id)).name).toBe('React')
  })

  it('a recurring payment that the app books while the restore is running is not booked twice', async () => {
    const account = fullAccount()
    Object.assign(account.recurring_rules[0], { active: true, next_date: '2026-01-31' })
    const person = await fullPerson(account)
    const file = await exported()
    await eraseAll(person)
    let posted
    database.wire.intercept = async (request, run) => {
      const answer = await run()
      if (posted === undefined && request.method === 'POST' && request.name === 'recurring_rules') {
        posted = 0
        posted = await postDueRecurring('2026-03-05')
      }
      return answer
    }
    expect(await restore(file)).toEqual([])
    expect(posted).toBe(1)
    const paid = await person.db.list('transactions')
    expect(paid.map((t) => t.note)).toEqual(['Rent, January'])
  })
})

describe('a restore that does not go through', () => {
  const drinks = (n) => Array.from({ length: n }, (_, i) => ({ log_date: '2026-03-02', amount_ml: 100 + i }))

  it('stops when the connection is lost, says so, and the same file continues without loss or doubles', async () => {
    const person = await fullPerson()
    await person.db.insert('water_logs', drinks(900))
    const before = await everything(person)
    const file = parseBackup(await exported())
    await eraseAll(person)
    let sent = 0
    database.wire.intercept = async (request, run) => {
      if (request.method !== 'POST' || request.name !== 'water_logs') return run()
      if (++sent === 3) await run() // written, but the answer is lost
      if (sent >= 3) throw lostConnection()
      return run()
    }
    const progress = []
    const stopped = importBackup({ ...file, name: 'mine.json' }, (done, total) => progress.push([done, total]), { pauses: [1, 1] })
    await expect(stopped).rejects.toThrow(/connection was lost.*\d+ of \d+ records are in.*same file again/i)
    expect(sent).toBe(5) // two more tries
    expect(unfinishedRestore()).toMatchObject({ name: 'mine.json', done: progress.at(-1)[0], total: progress.at(-1)[1] })
    expect((await person.db.list('water_logs')).length).toBe(600)

    database.wire.intercept = null
    expect(await importBackup(file)).toEqual([])
    expect(plain(person, await everything(person))).toEqual(plain(person, before))
    expect(unfinishedRestore()).toBeNull()
  })

  it('goes on by itself after a short interruption', async () => {
    const person = await fullPerson()
    const file = await exported()
    await eraseAll(person)
    let n = 0
    database.wire.intercept = (_request, run) => {
      if (_request.method === 'POST' && ++n % 3 === 0) throw lostConnection()
      return run()
    }
    expect(await restore(file)).toEqual([])
  })

  it('can be stopped at any table: an automation is never on before its past runs are back', async () => {
    const person = await fullPerson()
    const before = await everything(person)
    const file = await exported()
    await eraseAll(person)
    database.wire.intercept = (request, run) => {
      if (request.method === 'POST' && request.name === 'automation_executions') throw lostConnection()
      return run()
    }
    await expect(restore(file)).rejects.toThrow(/connection was lost/)
    expect((await person.db.list('automation_workflows'))[0].enabled).toBe(false)
    database.wire.intercept = null
    expect(await restore(file)).toEqual([])
    expect(plain(person, await everything(person))).toEqual(plain(person, before))
  })

  it('a refused record does not hold up the others, and is named with the reason', async () => {
    const person = await fullPerson()
    const file = JSON.parse(await exported())
    await eraseAll(person)
    const habit = { ...file.tables.habits[0], id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Broken', frequency: 'hourly' }
    file.tables.habits.push(habit)
    file.tables.habit_logs.push({ ...file.tables.habit_logs[0], id: 'aaaaaaaa-0000-4000-8000-000000000002', habit_id: habit.id })
    const left = await restore(JSON.stringify(file))
    expect(left).toEqual([
      { table: 'Habits', name: 'Broken, 2026-02-01', reason: 'One of the values is not allowed.' },
      expect.objectContaining({ table: 'Habit check-ins', reason: expect.stringMatching(/belongs to/) }),
    ])
    const have = await everything(person)
    for (const t of ALL_TABLES) expect(have[t].length, t).toBe(file.tables[t].length - (['habits', 'habit_logs'].includes(t) ? 1 : 0))
    expect(unfinishedRestore()).toBeNull()
  })

  it.each([
    ['study_sessions', (r) => r.status === 'running', { session_date: '2026-04-01', status: 'running' }, /timer is running/],
    ['habit_pauses', (r) => !r.end_date, { habit_id: ids.habit, start_date: '2026-04-01' }, /habit is paused/],
    ['time_entries', () => true, { category: 'work', start_at: '2026-03-01T12:30:00Z', end_at: '2026-03-01T13:00:00Z' }, /already logged/],
  ])('says what is in the way: %s', async (table, which, row, reason) => {
    const person = await fullPerson()
    const file = await exported()
    await person.db.remove(table, (await person.db.list(table)).find(which).id)
    const [mine] = await person.db.insert(table, [row])
    const left = await restore(file)
    expect(left).toEqual([expect.objectContaining({ reason: expect.stringMatching(reason) })])
    expect(await person.db.get(table, mine.id)).toMatchObject({ id: mine.id }) // what is there now stays
    await person.db.remove(table, mine.id)
    expect(await restore(file)).toEqual([])
  })

  it('an alert of the last half hour comes back although the database remembers raising it', async () => {
    const person = await fullPerson()
    const file = await exported()
    await person.db.removeMany(
      'notifications',
      (await person.db.list('notifications')).map((n) => n.id),
    )
    expect(await restore(file)).toEqual([])
    expect((await person.db.list('notifications')).some((n) => n.dedupe_key?.startsWith('cal:'))).toBe(true)
  })

  it('a check-in of today in the person’s time zone goes in: the settings come first', async () => {
    const day = (hours) => new Date(Date.now() + hours * 3600e3).toISOString().slice(0, 10)
    const account = fullAccount()
    account.user_settings[0].timezone = 'Pacific/Kiritimati'
    Object.assign(account.challenges[0], { start_date: day(-24), end_date: day(72) })
    account.challenge_checkins = [{ ...account.challenge_checkins[0], checkin_date: day(14) }]
    const person = await fullPerson(account)
    const file = await exported()
    await eraseAll(person)
    await person.db.update('user_settings', (await person.db.list('user_settings'))[0].id, { timezone: 'Pacific/Pago_Pago' })
    expect(await restore(file)).toEqual([])
  })

  it('a link to a record that is not there is emptied; a record that cannot be without it is named', async () => {
    const person = await fullPerson()
    const file = JSON.parse(await exported())
    await eraseAll(person)
    file.tables.goals = []
    const left = await restore(JSON.stringify(file))
    expect(left).toEqual([{ table: 'Milestones', name: 'First talk, 2026-04-01', reason: expect.stringMatching(/belongs to/) }])
    expect((await person.db.list('notes'))[0]).toMatchObject({ title: 'Ideas', goal_id: null, task_id: ids.task })
  })
})

describe('older and newer files', () => {
  it('loads an older file: missing tables are left alone, missing fields get the database’s default', async () => {
    const person = await fullPerson()
    const file = JSON.parse(await exported())
    await eraseAll(person)
    delete file.app_version
    delete file.profile
    delete file.tables.time_entries
    for (const r of file.tables.exercise_logs) {
      delete r.set_type
      delete r.superset
    }
    delete file.tables.tasks[0].alert_minutes
    expect(await restore(JSON.stringify(file, null, 2))).toEqual([])
    expect((await person.db.list('exercise_logs')).map((r) => r.set_type)).toEqual(['normal', 'normal'])
    expect((await person.db.list('tasks'))[0].alert_minutes).toEqual([])
    expect(await person.db.list('time_entries')).toEqual([])
  })

  it('refuses a newer file with fields or tables it does not know, before anything is written', async () => {
    await fullPerson()
    const file = JSON.parse(await exported())
    expect(() => parseBackup(JSON.stringify({ ...file, app_version: '999.0.0' }))).not.toThrow() // newer, but nothing unknown in it
    file.tables.workouts[0].rpe = 8
    expect(() => parseBackup(JSON.stringify({ ...file, app_version: '999.0.0' }))).toThrow(/newer version.*Reload/)
    expect(parseBackup(JSON.stringify(file)).ignored).toEqual(['workouts.rpe']) // written by hand: said, and left out
    expect(parseBackup(JSON.stringify(file)).tables.workouts[0]).not.toHaveProperty('rpe')
    file.tables.dreams = []
    expect(() => parseBackup(JSON.stringify({ ...file, app_version: '999.0.0' }))).toThrow(/newer version/)
    expect(() => parseBackup(JSON.stringify(file))).toThrow(/Unknown table/)
  })

  it('a field that the database itself does not have yet stops only its table', async () => {
    const person = await fullPerson()
    const file = await exported()
    await eraseAll(person)
    database.columns.exercise_logs.delete('superset')
    try {
      const left = await restore(file)
      expect(left).toHaveLength(2)
      expect(left[0].reason).toMatch(/run supabase\/migrations\/0043/)
      expect(await person.db.list('time_entries')).toHaveLength(1)
    } finally {
      database.columns.exercise_logs.add('superset')
    }
  })
})

describe('nothing is silently missing', () => {
  const lockFinance = async (person) => {
    await person.security.setPin('739152')
    await person.security.setLockModules('modules', ['finance'])
  }

  it('makes no file while a module is locked, also when it gets locked meanwhile', async () => {
    const person = await fullPerson()
    await lockFinance(person)
    const file = await exported()
    let locked = false
    database.wire.intercept = async (request, run) => {
      if (request.name === 'budgets' && !locked) {
        locked = true
        await person.security.lock()
      }
      return run()
    }
    await expect(buildExport()).rejects.toThrow(/Finance was locked/)
    await expect(assertUnlocked()).rejects.toThrow(/Finance/)
    await expect(restore(file)).rejects.toThrow(/Finance was locked.*Nothing was deleted/)
    await person.security.verifyPin('739152')
    expect((await buildExport()).tables.budgets).toHaveLength(2)
  })

  it('a restore that meets a lock half way stops, and continues after unlocking', async () => {
    const person = await fullPerson()
    await lockFinance(person)
    const before = await everything(person)
    const file = await exported()
    await eraseAll(person)
    database.wire.intercept = async (request, run) => {
      if (request.name === 'budgets' && request.method === 'POST') await person.security.lock()
      return run()
    }
    await expect(restore(file)).rejects.toThrow(/Finance was locked/)
    database.wire.intercept = null
    await person.security.verifyPin('739152')
    expect(await restore(file)).toEqual([])
    expect(plain(person, await everything(person))).toEqual(plain(person, before))
  })

  it('sends waiting changes first, and counts those that still wait', async () => {
    await newPerson()
    const flush = vi.spyOn(sync, 'syncNow').mockResolvedValue()
    vi.spyOn(sync, 'entries').mockReturnValue([{}, {}])
    const made = await makeBackup()
    expect(flush).toHaveBeenCalled()
    expect(made).toMatchObject({ waiting: 2, records: 1 }) // the settings
  })

  it('reads again when rows move between two pages, or when a new record names one that was read before', async () => {
    const person = await newPerson()
    await person.db.insert(
      'water_logs',
      Array.from({ length: 1500 }, (_, i) => ({ log_date: '2026-03-02', amount_ml: 100 + i })),
    )
    const [first] = await person.db.list('water_logs')
    let done = false
    let linked = false
    database.wire.intercept = async (request, run) => {
      const answer = await run()
      if (request.name === 'water_logs' && !done) {
        done = true
        await person.db.remove('water_logs', first.id)
      }
      if (request.name === 'goals' && request.method === 'GET' && !linked) {
        linked = true
        const [goal] = await person.db.insert('goals', [{ title: 'New' }])
        await person.db.insert('milestones', [{ goal_id: goal.id, title: 'Step' }])
      }
      return answer
    }
    const { tables } = await buildExport()
    expect(new Set(tables.water_logs.map((r) => r.id)).size).toBe(1499)
    expect(tables.water_logs.some((r) => r.id === first.id)).toBe(false)
    expect(tables.goals.map((g) => g.id)).toEqual(tables.milestones.map((m) => m.goal_id))
  })

  it('refuses to make a file when the database counts more rows than it gives', async () => {
    const person = await newPerson()
    await person.db.insert('water_logs', [{ log_date: '2026-03-02', amount_ml: 100 }])
    const count = person.db.count
    person.db.count = async (t) => (await count(t)) + (t === 'water_logs' ? 1 : 0)
    await expect(buildExport()).rejects.toThrow(/changing while it is being read/)
  })
})

describe(
  'years of data',
  () => {
    it('more than a thousand rows of a table go out and come back', async () => {
      const person = await newPerson()
      await person.db.insert(
        'water_logs',
        Array.from({ length: 2300 }, (_, i) => ({ log_date: '2026-03-02', amount_ml: 100 + i })),
      )
      const before = await everything(person)
      expect(before.water_logs.length).toBeGreaterThan(2 * MAX_ROWS)
      const file = await exported()
      await eraseAll(person)
      database.requests.length = 0
      expect(await restore(file)).toEqual([])
      expect(plain(person, await everything(person))).toEqual(plain(person, before))
      expect(Math.max(...database.requests.filter((r) => r.method === 'POST').map((r) => r.rows))).toBeLessThanOrEqual(200)
    })

    it('five years of daily use fit in a file, and every row is in it', async () => {
      const person = await newPerson()
      // [table, rows a day, columns, values for row i of day d]
      const daily = [
        ['health_logs', 1, 'log_date, sleep_minutes, water_ml, steps, notes', `d, 430, 2300, 8000, 'A normal day'`],
        ['water_logs', 8, 'log_date, log_time, amount_ml', `d, '09:00', 250`],
        ['food_logs', 6, 'log_date, meal_type, name, category, kcal, protein_g', `d, 'breakfast', 'Idli with sambar', 'Tiffin', 180, 6.5`],
        ['tasks', 5, 'title, due_date, status, notes', `'Something to do', d, 'done', 'With a short note about it'`],
        [
          'exercise_logs',
          15,
          'workout_id, exercise_name, set_number, reps, weight_kg',
          `(select id from workouts where user_id = $1), 'Squat', 1, 5, 60`,
        ],
        ['transactions', 4, 'type, amount_paise, category, txn_date, note', `'expense', 12000, 'Food', d, 'Lunch at the usual place'`],
        ['notifications', 8, 'title, body, link, created_at', `'Time to drink water', 'How much was it?', '/health', d`],
        ['journal_entries', 1, 'entry_date, content', `d, repeat('Today was a good day. ', 25)`],
        ['focus_sessions', 3, 'session_date, planned_minutes', `d, 25`],
        [
          'time_entries',
          6,
          'category, start_at, end_at',
          `'work', d + i * interval '2 hours', d + i * interval '2 hours' + interval '1 hour'`,
        ],
        ['automation_executions', 3, 'workflow_name, trigger_kind, status', `'Evening check', 'schedule_daily', 'completed'`],
      ]
      await person.db.insert('workouts', [{ workout_date: '2026-01-01' }])
      await database.sql(`set session_replication_role = replica`) // the rows as they lie there, without the triggers of five years
      for (const [t, perDay, columns, values] of daily)
        await database.sql(
          `insert into ${t} (user_id, ${columns}) select $1, ${values}
           from (select d::date as d, i from generate_series(date '2022-01-01', date '2026-12-31', '1 day') d, generate_series(1, ${perDay}) i) x`,
          [person.id],
        )
      await database.sql(`set session_replication_role = origin`)
      database.requests.length = 0
      const { text, records } = await makeBackup()
      const days = 1826
      expect(records).toBe(days * daily.reduce((n, [, perDay]) => n + perDay, 0) + 2)
      expect(text.length).toBeLessThan(MAX_BACKUP_BYTES / 5) // about 41 MB
      const plan = await analyzeBackup(parseBackup(text))
      expect(plan.reduce((n, p) => n + p.same, 0)).toBe(records)
    })
  },
  LONG,
)

// The backup file: made here, checked here, and restored here. apps/web/tests/backupDatabase.test.js proves on the real migrations that every record comes back.
import { z } from 'zod'
import { compareVersions } from '@lifetrack/core/banners'
import { closedModules, listModules, LOCKABLE_MODULES } from '@lifetrack/core/moduleLocks'
import { classifyError } from '@lifetrack/core/offlineSync'
import { ALL_TABLES, LINKS } from '@lifetrack/constants/schema'
import { isNotInstalled } from '@lifetrack/data'
import { rowSchemas } from '@lifetrack/schemas'
import * as store from '@/hooks/store'
import { isAvatar } from '@/lib/avatar'
import { APP_VERSION } from '@/lib/version'
import * as sync from '@/sync'
import { EXPORTABLE } from './csv'
import { db } from './db'
import { isDemo } from './demo'
import { AppError, toAppError } from './errors'
import { markRestore } from './restoreMarker'
import { planRestore, withKnownLinks } from './restorePlan'
import { security } from './security'
import { getUserId } from './session'

export const BACKUP_VERSION = 1
export const MAX_BACKUP_BYTES = 250 * 1024 * 1024

const NAMES = { user_settings: 'Settings', application_history: 'Application history', ...Object.fromEntries(EXPORTABLE) }
export const tableName = (table) => NAMES[table] ?? table

/** `work` for every item, a few at a time. */
async function each(items, work, atOnce = 4) {
  const left = [...items]
  const worker = async () => {
    while (left.length) await work(left.shift())
  }
  await Promise.all(Array.from({ length: atOnce }, worker))
}

const PAUSES = [1_000, 3_000, 8_000]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** Lost connections and busy servers get a few more tries. Everything here may be sent twice: rows go by their id. */
async function persist(ask, pauses = PAUSES) {
  for (let i = 0; ; i++) {
    try {
      return await ask()
    } catch (e) {
      const kind = classifyError(e)
      const busy = kind === 'network' || (kind === 'transient' && e.code !== '57014') // 57014: it took too long, a smaller chunk may not
      if (!busy || i >= pauses.length) throw Object.assign(toAppError(e), { stops: busy || kind === 'auth' })
      await wait(pauses[i])
    }
  }
}

/**
 * Stops unless everything is unlocked: the database answers for a locked module with nothing at all, which looks like an empty table. Resolves to whether this
 * account uses a lock.
 */
export async function assertUnlocked(pauses) {
  if (isDemo()) return false
  let state
  try {
    state = await persist(() => security.getState(), pauses)
  } catch (e) {
    if (isNotInstalled(e)) return false
    throw e
  }
  const closed = closedModules(state)
  if (state.locked || closed.length)
    throw new AppError(`${closed.length ? listModules(closed) : 'LifeTrack'} was locked in the meantime. Unlock it and try again.`, {
      code: 'LOCKED',
    })
  return state.appLockEnabled
}

// ------------------------------------------------------------------- export
const lockable = new Set(LOCKABLE_MODULES.flatMap((m) => m.tables))

/** All rows of a table. The database counts them as well: pages that shift while another device deletes something can leave a row out. */
async function readAll(table) {
  for (let i = 0; i < 4; i++) {
    const rows = await persist(() => db.list(table))
    if (rows.length === (await persist(() => db.count(table)))) return rows
  }
  throw new AppError('Your data is changing while it is being read. Try again in a moment.')
}

/** Full export, read straight from the database (not the cache) so it is always complete. */
export async function buildExport() {
  await sync.syncNow() // changes made here without a connection
  const locks = await assertUnlocked()
  const tables = Object.fromEntries(ALL_TABLES.map((t) => [t, []]))
  const read = async (t) => {
    tables[t] = await readAll(t)
    if (locks && lockable.has(t)) await assertUnlocked()
  }
  await each(ALL_TABLES, read)
  // Something made on another device in the meantime: its table was read before, and one that names it afterwards.
  for (let i = 0; i < 3; i++) {
    const again = new Set()
    for (const [t, links] of Object.entries(LINKS))
      for (const [column, parent] of Object.entries(links)) {
        const ids = new Set(tables[parent].map((r) => r.id))
        if (tables[t].some((r) => r[column] != null && !ids.has(r[column]))) again.add(parent)
      }
    if (!again.size) break
    await each(again, read)
  }
  const profile = await persist(() => db.get('profiles', getUserId()))
  return {
    app: 'lifetrack',
    version: BACKUP_VERSION,
    app_version: APP_VERSION,
    exported_at: new Date().toISOString(),
    profile: { avatar: profile?.avatar ?? null },
    tables,
  }
}

/** The file's text, one record per line. */
export function backupText({ tables, ...head }) {
  const lists = Object.entries(tables).map(([t, rows]) => `${JSON.stringify(t)}:[${rows.map((r) => `\n${JSON.stringify(r)}`).join(',')}]`)
  return `${JSON.stringify(head).slice(0, -1)},"tables":{\n${lists.join(',\n')}\n}}`
}

/** A backup ready to be saved, and how many changes on this device are not in it because the server does not have them yet. */
export async function makeBackup() {
  await sync.syncNow()
  const waiting = sync.entries().length
  const data = await buildExport()
  return { text: backupText(data), waiting, records: Object.values(data.tables).reduce((n, rows) => n + rows.length, 0) }
}

// --------------------------------------------------------------- reading a file
const NEWER = 'This backup was made by a newer version of LifeTrack. Reload the page to get that version, then restore the file.'
const envelope = z.object({
  app: z.literal('lifetrack', { error: 'This is not a LifeTrack backup file.' }),
  version: z.number().int().max(BACKUP_VERSION, NEWER),
  app_version: z.string().optional().catch(undefined),
  exported_at: z.any(),
  profile: z.object({ avatar: z.any() }).optional().catch(undefined),
  tables: z.record(z.string(), z.array(z.object({ id: z.string().min(1) }).passthrough())),
})

/** The backup in a file, checked before anything is written. `ignored`: fields in it that LifeTrack does not know. */
export function parseBackup(text) {
  if (typeof text !== 'string' || text.length > MAX_BACKUP_BYTES) throw new AppError('That backup file is too large.')
  let json
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new AppError('That file is not valid JSON. It may not have been downloaded completely.')
  }
  const r = envelope.safeParse(json)
  if (!r.success) throw new AppError(r.error.issues[0].message)
  const backup = r.data
  const unknown = Object.keys(backup.tables).filter((t) => !ALL_TABLES.includes(t))
  const ignored = new Set()
  for (const [t, rows] of Object.entries(backup.tables)) {
    const known = rowSchemas[t]?.shape
    if (known) for (const row of rows) for (const c in row) if (!(c in known)) ignored.add(`${t}.${c}`)
  }
  if ((unknown.length || ignored.size) && backup.app_version && compareVersions(backup.app_version, APP_VERSION) > 0)
    throw new AppError(NEWER)
  if (unknown.length) throw new AppError(`Unknown table(s) in backup: ${unknown.join(', ')}`)
  for (const field of ignored) {
    const [t, column] = field.split('.')
    for (const row of backup.tables[t]) delete row[column]
  }
  return { ...backup, ignored: [...ignored] }
}

export const summarizeBackup = (b) =>
  Object.entries(b.tables)
    .filter(([, rows]) => rows.length)
    .map(([t, rows]) => ({ table: t, count: rows.length }))

// ------------------------------------------------------------------ restore
/** What the account has now in the tables of the backup, and in those they link to. */
async function readAccount(backup, pauses) {
  const wanted = Object.keys(backup.tables).filter((t) => backup.tables[t].length)
  const account = {}
  await assertUnlocked(pauses)
  await each(new Set([...wanted, ...wanted.flatMap((t) => Object.values(LINKS[t] ?? {}))]), async (t) => {
    account[t] = await persist(() => db.list(t), pauses)
  })
  await assertUnlocked(pauses)
  return account
}

/**
 * What a restore would do, counted before anything is written: per table, how many records are new, how many are in this account with other values (and would
 * be set back to the backup's), and how many are the same. `existing` is the last two together. Reads only.
 */
export async function analyzeBackup(backup) {
  const plan = planRestore(backup.tables, await readAccount(backup), getUserId())
  return Object.entries(plan).map(([table, { fresh, changed, same }]) => ({
    table,
    total: fresh.length + changed.length + same,
    existing: changed.length + same,
    fresh: fresh.length,
    changed: changed.length,
    same,
  }))
}

const CHUNK = 200
// New rows that first go in with another value, and get their own in the next round:
//  - an automation starts switched off, or it would run again before the list of its past runs is back;
//  - a calendar alert goes in without its key: the database refuses one that was raised in the last half hour, also when it was erased since.
const HOLD = {
  automation_workflows: (r) => (r.enabled ? { enabled: false } : null),
  notifications: (r) => (r.dedupe_key?.startsWith('cal:') ? { dedupe_key: null } : null),
}
const WHOLE_TABLE = ['PGRST204', 'PGRST205', '42P01'] // the database does not have this table or field: no row of it can go in
const REASONS = {
  study_sessions: { 23505: 'Another study timer is running. Stop it, then restore this file again.' },
  habit_pauses: { 23505: 'This habit is paused at the moment. End that pause, then restore this file again.' },
  time_entries: { 23505: 'Another time entry is still running. Stop it, then restore this file again.' },
}

const nameOf = (r) =>
  [r.title, r.name, r.company, r.exercise_name, r.workflow_name, r.round_name, r.label, r.category].find(
    (v) => typeof v === 'string' && v.trim(),
  )
const dayOf = (r) =>
  Object.entries(r).find(([k, v]) => typeof v === 'string' && /(_date|_on|_at|month)$/.test(k) && k !== 'created_at' && v)?.[1]
const refusal = (table, row, reason) => ({
  table: tableName(table),
  name: [nameOf(row), dayOf(row)?.slice(0, 10)].filter(Boolean).join(', ') || 'Record',
  reason,
})

const send = (table, rows, pauses) => persist(() => db.upsert(table, rows, { onConflict: 'id' }), pauses)

/** Sends one chunk and calls `refuse` for the rows the database does not accept: those are found by halving, the others go in. */
async function sendChunk(table, rows, pauses, refuse) {
  try {
    await send(table, rows, pauses)
  } catch (e) {
    if (e.code === '42501') await assertUnlocked(pauses)
    if (e.stops) throw e
    if (rows.length === 1 || WHOLE_TABLE.includes(e.code)) return rows.forEach((r) => refuse(r, REASONS[table]?.[e.code] ?? e.message))
    const half = rows.length >> 1
    await sendChunk(table, rows.slice(0, half), pauses, refuse)
    await sendChunk(table, rows.slice(half), pauses, refuse)
  }
}

/** Rows sent together must have the same fields: one that an older file does not have is left to the database. */
function chunksOf(rows) {
  const alike = new Map()
  for (const r of rows) {
    const fields = Object.keys(r).sort().join()
    if (!alike.has(fields)) alike.set(fields, [])
    alike.get(fields).push(r)
  }
  return [...alike.values()].flatMap((list) =>
    Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK)),
  )
}

/** The database notes "created as …" for each application that goes in. Where the backup has that line itself, the new one goes again. */
async function dropExtraHistory({ rows }, now) {
  const ids = new Set(rows.map((h) => h.id))
  const begun = new Set(rows.filter((h) => !h.from_status).map((h) => h.application_id))
  const extra = now.filter((h) => !h.from_status && begun.has(h.application_id) && !ids.has(h.id)).map((h) => h.id)
  if (extra.length) await db.removeMany('application_history', extra)
}

/** The profile photo. The name is part of the sign-in and stays what it is in this account. */
async function restorePhoto(photo, me) {
  if (!isAvatar(photo)) return []
  const now = await db.get('profiles', me)
  if (!now || now.avatar === photo) return []
  try {
    await db.update('profiles', me, { avatar: photo })
    return []
  } catch (e) {
    if (toAppError(e).isNetwork) throw e
    return [{ table: 'Profile', name: 'Your photo', reason: 'It could not be saved. Add it again in Settings.' }]
  }
}

/**
 * Restore = merge: every record of the file that the account does not have is added, one it has with other values is set back to the file's, and nothing is
 * deleted. Then the account is read again and compared with the file, until nothing is missing or the rest is refused: so running it again, also after it was
 * stopped half way, only does what is left. Resolves to the records that could not come back: [{ table, name, reason }].
 */
export function importBackup(backup, onProgress, { pauses = PAUSES } = {}) {
  return store.quietly(async () => {
    const me = getUserId()
    let done = 0
    let total = null
    let refused = []
    let wrote = 0
    const bare = new Set() // sent without a link, because the record it names is not there
    const accepted = new Set() // sent with all its values: if the database keeps another spelling of one, that is no reason to send it again
    try {
      for (let round = 1; ; round++) {
        const account = await readAccount(backup, pauses)
        const plan = planRestore(backup.tables, account, me)
        const todo = Object.entries(plan).map(([table, p]) => [table, p, [...p.fresh, ...p.changed.filter((r) => !accepted.has(r.id))]])
        const count = todo.reduce((n, [, , rows]) => n + rows.length, 0)
        total ??= count
        if (!count) refused = []
        if (!count || round > 5 || (round > 2 && !wrote)) {
          if (plan.application_history) await dropExtraHistory(plan.application_history, account.application_history)
          break
        }
        if (round === 1) markRestore({ name: backup.name ?? null, done, total })
        refused = []
        wrote = 0
        const known = Object.fromEntries(Object.entries(account).map(([t, rows]) => [t, new Set(rows.map((r) => r.id))]))
        for (const [table, { fresh }, rows] of todo) {
          const isNew = new Set(fresh)
          const lost = new Set()
          const later = new Set()
          const cut = new Set()
          const refuse = (row, reason) => {
            lost.add(row.id)
            refused.push(refusal(table, row, reason))
          }
          const ready = []
          for (const row of rows) {
            const linked = withKnownLinks(table, row, (t, id) => known[t]?.has(id))
            if (!linked) {
              refuse(row, 'The record it belongs to is not in the backup or could not be restored.')
              continue
            }
            if (linked !== row && bare.has(row.id)) continue
            const held = isNew.has(row) ? HOLD[table]?.(row) : null
            if (linked !== row) cut.add(row.id)
            if (held) later.add(row.id)
            ready.push(held ? { ...linked, ...held } : linked)
          }
          for (const chunk of chunksOf(ready)) {
            await sendChunk(table, chunk, pauses, refuse)
            for (const r of chunk) {
              if (lost.has(r.id)) continue
              wrote++
              known[table].add(r.id)
              if (cut.has(r.id)) bare.add(r.id)
              else if (!later.has(r.id)) accepted.add(r.id)
            }
            if (round > 1) continue
            done += chunk.length
            onProgress?.(done, total, table)
            markRestore({ name: backup.name ?? null, done, total })
          }
        }
      }
      refused.push(...(await restorePhoto(backup.profile?.avatar, me)))
    } catch (e) {
      const cause = toAppError(e)
      const how = done < total ? ` ${done} of ${total} records are in.` : total ? ' The records are in, but not checked yet.' : ''
      const lead = cause.isNetwork ? 'The connection was lost.' : cause.message
      throw new AppError(`${lead}${how} Nothing was deleted. Restore the same file again to continue: nothing is added twice.`, {
        code: cause.code,
        isNetwork: cause.isNetwork,
        cause,
      })
    }
    markRestore(null)
    return refused
  })
}

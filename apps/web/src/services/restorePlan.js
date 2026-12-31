// What a restore has to do: the rows of a backup compared with the rows of the account. Reads and writes nothing (services/backup.js does).
import { sameValue } from '@lifetrack/core/offlineSync'
import { ALL_TABLES, LINKS, linkOptional, UNIQUES, uniqueKey } from '@lifetrack/constants/schema'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const isUuid = (v) => typeof v === 'string' && v.length === 36 && v.search(UUID) === 0

/**
 * Another id made of an account and an id: always the same one for the same two, so that restoring a file again finds the rows of the first time. For a row
 * whose own id cannot be used: another account of this database has it, or it now belongs to another record.
 */
export function otherId(account, id) {
  if (!isUuid(id)) return id
  const digits = (v) => v.replaceAll('-', '')
  const mask = isUuid(account) ? digits(account) : '0'.repeat(32)
  const hex = [...digits(id)].map((d, i) => (parseInt(d, 16) ^ parseInt(mask[i], 16)).toString(16))
  hex[12] = '8' // a valid uuid of the kind that anybody may make up
  hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16)
  return hex.join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** The row with every id that changed replaced, wherever it stands: in links, in the workout plan, in the Life Map's keys, in automations. */
function follow(row, ids) {
  if (!ids.size) return row
  const text = JSON.stringify(row)
  const next = text.replace(UUID, (id) => ids.get(id) ?? id)
  return next === text ? row : JSON.parse(next)
}

/** Which row of the account each row of the file is: the one with the same unique key (the topic "React", the 1st of March), the one with its id, or a new one. */
function place(table, rows, own, me, ids, out) {
  const have = new Set(own.map((r) => r.id))
  const taken = new Set()
  const settle = (row, id) => {
    taken.add(id)
    if (id !== row.id) out.set(row.id, id)
  }
  let rest = rows
  for (const unique of (UNIQUES[table] ?? []).filter((u) => !u.state)) {
    const byKey = new Map()
    for (const r of own) {
      const key = uniqueKey(unique, r)
      if (key) byKey.set(key, r.id)
    }
    if (!byKey.size) continue
    rest = rest.filter((row) => {
      const id = byKey.get(uniqueKey(unique, follow(row, ids)))
      if (!id || taken.has(id)) return true
      settle(row, id)
      return false
    })
  }
  for (const row of rest) {
    const foreign = row.user_id && row.user_id !== me && !have.has(row.id)
    settle(row, foreign || taken.has(row.id) ? otherId(me, row.id) : row.id)
  }
}

const sameIds = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)
// updated_at is set by the database whenever a row changes.
const sameRow = (row, now) => Object.keys(row).every((k) => k === 'updated_at' || row[k] === now[k] || sameValue(row[k], now[k]))

/**
 * @param file     table -> rows, as in the backup
 * @param account  table -> rows the account has now
 * @param me       the account's id
 * @returns table -> { rows, fresh, changed, same }: rows to add, rows to set back to the file's values (both ready to be sent), and how many need nothing. `rows`: all of them
 */
export function planRestore(file, account, me) {
  const rows = {}
  for (const t of ALL_TABLES) if (file[t]?.length) rows[t] = [...new Map(file[t].map((r) => [r.id, r])).values()]
  const tables = Object.keys(rows)
  // Where a row belongs can depend on where the rows it names belong (a check-in on its habit): repeated until nothing moves any more.
  let ids = new Map()
  for (let i = 0; i < 6; i++) {
    const next = new Map()
    for (const t of tables) place(t, rows[t], account[t] ?? [], me, ids, next)
    const settled = sameIds(ids, next)
    ids = next
    if (settled) break
  }
  const plan = {}
  for (const t of tables) {
    const now = new Map((account[t] ?? []).map((r) => [r.id, r]))
    plan[t] = { rows: [], fresh: [], changed: [], same: 0 }
    for (const { user_id: _owner, ...theirs } of rows[t]) {
      const row = follow(theirs, ids)
      const mine = now.get(row.id)
      plan[t].rows.push(row)
      if (!mine) plan[t].fresh.push(row)
      else if (sameRow(row, mine)) plan[t].same++
      else plan[t].changed.push(row)
    }
  }
  return plan
}

/**
 * The row with its links checked against `has(table, id)`. A link that may stay empty is emptied when the record it names is not there (better the note without
 * its goal than no note); without one it needs, the row cannot exist: null.
 */
export function withKnownLinks(table, row, has) {
  let out = row
  for (const [column, parent] of Object.entries(LINKS[table] ?? {})) {
    if (row[column] == null || has(parent, row[column])) continue
    if (!linkOptional(table, column)) return null
    out = { ...out, [column]: null }
  }
  return out
}

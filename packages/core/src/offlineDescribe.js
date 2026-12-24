import { fmtDay, formatMoney } from '@lifetrack/utils'

// Plain words for changes that wait to be sent: the web's Sync Center and the phone's list of waiting changes.
const TITLE_FIELDS = ['title', 'name', 'description', 'text', 'content', 'category', 'topic', 'company', 'role']
const DAY_FIELDS = ['log_date', 'entry_date', 'measured_on']
const TICKS = { done: 'Habit ticked', skipped: 'Habit skipped', rest: 'Habit rest day' }
const pickTitle = (...sources) => {
  for (const src of sources) for (const f of TITLE_FIELDS) if (src?.[f] && typeof src[f] === 'string') return src[f]
  return null
}
const nice = (table) =>
  String(table)
    .replace(/_/g, ' ')
    .replace(/ies$/, 'y')
    .replace(/s$/, '')

/**
 * What a waiting change is about and what was done.
 * @param {any} op
 * @param {(table: string, id: string) => string | undefined} [nameOf] the name of another row: a tick says nothing without its habit
 */
export function describeEntry(op, nameOf = () => undefined) {
  const sources = [op.rows?.[0], op.patch, op.base, op.conflict?.server]
  const value = (field) => sources.find((s) => s?.[field])?.[field]
  const day = DAY_FIELDS.map(value).find(Boolean)
  if (op.table === 'habit_logs') {
    const what = op.kind === 'remove' ? 'Habit unticked' : (TICKS[value('status')] ?? 'Habit changed')
    return { title: nameOf('habits', value('habit_id')) ?? 'A habit', what: day ? `${what}, ${fmtDay(day, 'd MMM')}` : what }
  }
  const title = pickTitle(...sources) ?? (day ? fmtDay(day, 'd MMM yyyy') : `a ${nice(op.table)}`)
  const what = { insert: 'New', update: 'Edited', upsert: 'Saved', remove: 'Deleted' }[op.kind]
  return { title, what: what ? `${what} ${nice(op.table)}` : 'Change' }
}
const isMoney = (key) => /_paise$/.test(key)
export const fieldLabel = (key) =>
  String(key)
    .replace(/_paise$/, '')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase())
/** A value to choose between. `key`: its column, so that money is shown as money. */
export const showValue = (v, key = '') => {
  if (v === undefined || v === null || v === '') return '—'
  if (isMoney(key)) return formatMoney(v)
  return typeof v === 'object' ? JSON.stringify(v) : String(v)
}
export function timeAgo(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

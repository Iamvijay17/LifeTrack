// A small server that another device can also write to, for tests of saving with an app's real store:
//   web:   vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
//   phone: jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
import { DEFAULTS } from '@lifetrack/constants/schema'
import { AppError, toAppError } from '../errors'
import { createSupabaseAdapter } from '../supabaseAdapter'
import { createMemorySupabase } from './memorySupabase'

const ME = 'u1'
let client, real
/**
 * `rows`: what the server holds. `sent`: every write as [table, row], a function call as [name, arguments]. `during`: runs while the next write is on its way.
 * @type {{ rows: Record<string, any[]>, sent: [string, any][], during: (() => void) | null, reads: Promise<void> | null, writes: Promise<void> | null, fail: Error | null, lost: Error | null }}
 */
export const server = { rows: {}, sent: [], during: null, reads: null, writes: null, fail: null, lost: null }
/** Takes something that is used once. @param {'during' | 'fail' | 'lost'} key */
const take = (key) => { const v = server[key]; server[key] = null; return v }

export function resetServer() {
  client = createMemorySupabase({ currentUser: () => ME })
  real = createSupabaseAdapter(client)
  Object.assign(server, { rows: client.tables, sent: [], during: null, reads: null, writes: null, fail: null, lost: null })
}
/** Puts rows in the tables; what a row does not name has its default. @param {Record<string, object[]>} tables */
export function fill(tables) {
  const at = '2025-12-01T00:00:00.000Z'
  for (const [t, rows] of Object.entries(tables))
    server.rows[t] = rows.map((r, i) => structuredClone({ ...DEFAULTS[t], id: `${t}-${i + 1}`, user_id: ME, created_at: at, updated_at: at, ...r }))
}
/** A slow connection: `const go = pause()` holds every write (or 'reads') until `go()`. @param {'writes' | 'reads'} [what] */
export function pause(what = 'writes') {
  let release = () => {}
  server[what] = new Promise((r) => { release = r })
  return () => { server[what] = null; release() }
}
/** Another device changes the first row of a table, or adds one. The app under test has not heard of it. */
export const elsewhere = (table, patch) => client.from(table).update(patch).eq('id', server.rows[table][0].id).run()
export const addedElsewhere = (table, row) => client.from(table).insert(row).run()
/** The next write is refused. */
export const refuse = () => { server.fail = new AppError('The server said no.') }
/** The next write is done, but the connection is gone before the answer arrives: to the app it looks like one that never got there. */
export const loseAnswer = () => { server.lost = toAppError(new TypeError('Network request failed')) }

const read = (name) => async (...args) => { await server.reads; return real[name](...args) }
const write = (name, sent) => async (...args) => {
  server.sent.push(...sent(...args))
  take('during')?.()
  await server.writes
  const refused = take('fail')
  if (refused) throw refused
  const answer = await real[name](...args)
  const lost = take('lost')
  if (lost) throw lost
  return answer
}
const each = (table, rows) => rows.map((r) => [table, r])
const gone = (table, id) => [[table, { removed: id }]]
export const db = {
  list: read('list'),
  get: read('get'),
  find: read('find'),
  insert: write('insert', each),
  upsert: write('upsert', each),
  update: write('update', (table, _id, patch) => [[table, patch]]),
  remove: write('remove', gone),
  removeMany: write('removeMany', (table, ids) => ids.flatMap((id) => gone(table, id))),
  rpc: write('rpc', (name, args) => [[name, args]]),
  subscribe: () => () => {},
}
// What else the two modules it stands in for export.
export const isDevMode = false
export const supabase = null
export const authService = null

resetServer()

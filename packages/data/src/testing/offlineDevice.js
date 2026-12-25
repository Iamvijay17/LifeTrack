// TEST DOUBLES ONLY, for saving without a connection: a device's disk and a server, both of which outlive the app and can stop working.
import { createMemorySupabase } from './memorySupabase'
import { createSupabaseAdapter } from '../supabaseAdapter'
import { AppError } from '../errors'

/** Entries as text, so nothing in memory is shared with what was "written". */
export function createTestDisk() {
  const entries = new Map()
  const works = () => {
    if (disk.failing) throw new Error('disk full')
  }
  const disk = {
    entries,
    failing: false,
    read: async (user) => {
      works()
      return [...entries.values()].map((t) => JSON.parse(t)).filter((e) => e.user === user)
    },
    write: async (entry) => {
      works()
      entries.set(entry.id, JSON.stringify(entry))
    },
    erase: async (entry) => {
      works()
      entries.delete(entry.id)
    },
    wipe: async (user) => {
      works()
      for (const [id, t] of entries) if (!user || JSON.parse(t).user === user) entries.delete(id)
    },
  }
  return disk
}

const noConnection = () => new AppError("Can't reach the server.", { isNetwork: true })
const denied = () => new AppError('You do not have permission to do that. Try signing in again.', { code: '42501' })
const WRITES = ['insert', 'update', 'upsert', 'remove', 'removeMany', 'rpc']

/**
 * A server that outlives the devices, over the in-memory database (ids, unique rules, defaults, row ownership, a server-owned updated_at), with a connection
 * that can fail in the ways that matter: gone, or gone before the answer arrives. `db` is this device's way to it; `other` another device of the same person,
 * always connected. `links`: a row may only point to one that is there, and deleting a row does to the ones that point to it what the real database does.
 */
export function createTestServer(user, { links = false } = {}) {
  const client = createMemorySupabase({ currentUser: () => server.user, links })
  const real = createSupabaseAdapter(client)
  /** @type {any} */
  const server = {
    user,
    online: true,
    /** The app is locked (Row Level Security): reads find nothing, writes are refused. */
    locked: /** @type {(table: string) => boolean} */ (() => false),
    /** Names of requests whose answer gets lost, once each: the server does them, the device sees a dropped connection. */
    lose: /** @type {string[]} */ ([]),
    /** Names of requests that never get an answer, not even a failure, once each: the server does them, the connection just goes quiet. */
    silent: /** @type {string[]} */ ([]),
    /** Errors for the next writes. */
    refuse: /** @type {Error[]} */ ([]),
    log: /** @type {any[][]} */ ([]),
    other: real,
    rows: (table) => client.dump(table),
    writes: () => server.log.filter(([name]) => WRITES.includes(name)).map(([name, table]) => `${name} ${table}`),
    db: new Proxy(real, {
      get: (target, name) => async (...args) => {
        server.log.push([name, ...args])
        await Promise.resolve()
        if (!server.online) throw noConnection()
        const isWrite = WRITES.includes(name)
        if (server.locked(args[0])) {
          if (isWrite) throw denied()
          return name === 'get' ? null : []
        }
        if (isWrite && server.refuse.length) throw server.refuse.shift()
        const out = await target[name](...args)
        const quiet = server.silent.indexOf(name)
        if (quiet >= 0) {
          server.silent.splice(quiet, 1)
          return new Promise(() => {})
        }
        const lost = server.lose.indexOf(name)
        if (lost < 0) return out
        server.lose.splice(lost, 1)
        throw noConnection()
      },
    }),
  }
  return server
}

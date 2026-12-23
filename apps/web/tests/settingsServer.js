// A small server with one row of account settings that another device can also write to, for tests of saving settings with the real store and queue:
//   vi.mock('@/services/db', () => import('./settingsServer'))
import { AppError } from '@/services/errors'

export const net = { online: true, row: null, tick: 0, delays: [], fail: null, failOnce: null }
export const resetNet = () => Object.assign(net, { online: true, row: null, delays: [], fail: null, failOnce: null })

/** Postgres stores jsonb with its keys sorted, so what comes back is in another order than what was sent. */
const jsonb = (v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(
        Object.keys(v)
          .sort((a, b) => a.length - b.length || (a < b ? -1 : 1))
          .map((k) => [k, jsonb(v[k])]),
      )
    : v
/** What another device writes. */
export const write = (patch) => {
  net.row = {
    id: 's1',
    user_id: 'u1',
    ...net.row,
    ...jsonb(patch),
    updated_at: new Date(Date.UTC(2026, 0, 1) + ++net.tick * 1000).toISOString(),
  }
  return structuredClone(net.row)
}
const gate = async () => {
  if (!net.online) throw new AppError("Can't reach the server.", { isNetwork: true })
  if (net.fail) throw net.fail
  if (net.failOnce) {
    const e = net.failOnce
    net.failOnce = null
    throw e
  }
}

export const isDevMode = false
export const db = {
  list: async () => (await gate(), net.row ? [structuredClone(net.row)] : []),
  get: async () => (await gate(), structuredClone(net.row)),
  find: async () => (await gate(), net.row ? [structuredClone(net.row)] : []),
  insert: async (_t, rows) => {
    await gate()
    if (net.row) throw new AppError('That record already exists.', { code: '23505' }) // one row per person
    return [write(rows[0])]
  },
  upsert: async (_t, rows) => {
    await gate()
    const wait = net.delays.shift()
    if (wait) await new Promise((r) => setTimeout(r, wait))
    return [write(rows[0])]
  },
  update: async (_t, _id, patch) => (await gate(), write(patch)),
  subscribe: () => () => {},
}

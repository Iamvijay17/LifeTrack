// This browser's queue of waiting changes: kept encrypted in IndexedDB and shared by every tab. What a queue may and may not do is in
// @lifetrack/data/offlineQueue, which the phone uses too.
import { createQueue } from '@lifetrack/data/offlineQueue'
import { available, idb } from './idb'
import { open, seal, vaultReady } from './vault'

let chan
const keyOf = (id) => `op:${id}`
const disk = {
  async read(user) {
    const mine = []
    for (const [key, rec] of available() ? await idb.entries('outbox') : []) {
      const op = rec.user === user ? await open(rec.blob, key) : undefined
      if (op) mine.push(op)
    }
    return mine
  },
  async write(op) {
    if (!available() || !(await vaultReady())) throw new Error('This browser keeps nothing.')
    await idb.put('outbox', keyOf(op.id), { user: op.user, seq: op.seq, blob: await seal(op, keyOf(op.id)) })
  },
  erase: async (op) => void (available() && (await idb.del('outbox', keyOf(op.id)))),
  async wipe(user) {
    for (const [key, rec] of available() ? await idb.entries('outbox') : []) if (!user || rec.user === user) await idb.del('outbox', key)
  },
}
const tellTabs = () => {
  try {
    chan?.postMessage({ from: 'outbox' })
  } catch {
    /* channel closed */
  }
}

const writtenSubs = new Set()
// `tell` comes when the writing is over, which changes nothing in the list itself: the status has to hear of it separately.
const tell = () => {
  tellTabs()
  writtenSubs.forEach((f) => f())
}
export const onWritten = (f) => (writtenSubs.add(f), () => writtenSubs.delete(f))

export const queue = createQueue({ disk, shared: true, tell })
export const { subscribe, all, unwritten, enqueue, forTable, hasQueued, isBehind, stateOfRow, overlay, wipe } = queue
/** Leave the person's changes on disk (they sync after the next sign-in) but stop showing them. */
export const detach = queue.close

export function init(userId) {
  if (typeof BroadcastChannel !== 'undefined' && !chan) {
    chan = new BroadcastChannel('lifetrack-outbox')
    chan.onmessage = () => void queue.reload()
  }
  return queue.open(userId)
}

export const _reset = () => {
  queue.close()
  chan?.close()
  chan = undefined
}

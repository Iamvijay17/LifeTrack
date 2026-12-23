// What the person searched for lately: kept on this phone only, one list per account, and wiped when anyone signs out of it.

interface KeyValue {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<unknown>
  removeItem(key: string): Promise<unknown>
  getAllKeys(): Promise<readonly string[]>
}

export const MAX_RECENT = 8
const PREFIX = 'lifetrack:search:queries:'
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function createRecentSearches(storage: KeyValue) {
  // One change at a time, so two quick ones cannot overwrite each other and nothing is written back after a wipe that was asked for later.
  let queue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(job: () => Promise<T>, failed: T): Promise<T> => {
    const run = queue.then(job).catch(() => failed) // a convenience only: search works without storage
    queue = run
    return run
  }
  const load = async (uid: string): Promise<string[]> => {
    const raw = await storage.getItem(PREFIX + uid)
    try {
      const list = JSON.parse(raw ?? '[]')
      return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q).slice(0, MAX_RECENT) : []
    } catch { return [] }
  }
  const change = (uid: string | null, edit: (list: string[]) => string[]) =>
    inTurn(async () => {
      if (!uid) return []
      const next = edit(await load(uid)).slice(0, MAX_RECENT)
      await storage.setItem(PREFIX + uid, JSON.stringify(next))
      return next
    }, [] as string[])

  return {
    read: (uid: string | null) => inTurn(async () => (uid ? load(uid) : []), [] as string[]),
    /** Puts `query` first, without a repeat. One letter, or a pasted page of text, is not worth offering again. */
    remember: (uid: string | null, query: string) => {
      const q = query.trim()
      return change(uid, (list) => (q.length < 2 || q.length > 100 ? list : [q, ...list.filter((x) => !same(x, q))]))
    },
    forget: (uid: string | null, query: string) => change(uid, (list) => list.filter((x) => x !== query)),
    clear: (uid: string | null) => change(uid, () => []),
    /** Every account's list on this phone. It needs no user id: at sign-out the session may already be unreadable. */
    wipe: () => inTurn(async () => {
      const keys = (await storage.getAllKeys()).filter((k) => k.startsWith(PREFIX))
      await Promise.all(keys.map((k) => storage.removeItem(k)))
    }, undefined),
  }
}

// What was opened and which actions were run lately, as the palette and the search page list them. Pure functions: useRecents.js and
// search/history.js keep the lists in this browser.

export const RECENTS_MAX = 8

/** Adds (or moves to the front) an entry, keyed by kind and id, and keeps the newest few. Returns a new list. */
export function pushRecent(list, entry, max = RECENTS_MAX) {
  const key = (e) => `${e.kind}:${e.id}`
  return [entry, ...(list ?? []).filter((e) => key(e) !== key(entry))].slice(0, max)
}

/** Drops anything malformed from stored recents (storage is the user's to edit, and other versions may have written other shapes). */
export function sanitizeRecents(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (e) =>
        e &&
        typeof e.id === 'string' &&
        typeof e.kind === 'string' &&
        typeof e.label === 'string' &&
        typeof e.to === 'string' &&
        e.to.startsWith('/'),
    )
    .slice(0, RECENTS_MAX)
    .map(({ id, kind, label, sub, to, module }) => ({ id, kind, label, sub: typeof sub === 'string' ? sub : undefined, to, module }))
}

/** Counts a run of an action: `{ [id]: { n, at } }`. Returns a new map, keeping the 40 most recently used. */
export function bumpUsage(map, id, now = Date.now()) {
  const cur = map?.[id]
  const next = { ...(map ?? {}), [id]: { n: (cur?.n ?? 0) + 1, at: now } }
  const keep = Object.entries(next)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 40)
  return Object.fromEntries(keep)
}

/** Drops anything malformed from stored usage. */
export function sanitizeUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v && Number.isFinite(v.n) && v.n > 0 && Number.isFinite(v.at))
      .map(([k, v]) => [k, { n: v.n, at: v.at }]),
  )
}

/** Ids run at least `min` times, most-used first (ties: most recent first), at most `max`. */
export function frequentIds(map, { min = 2, max = 3 } = {}) {
  return Object.entries(map ?? {})
    .filter(([, v]) => v.n >= min)
    .sort((a, b) => b[1].n - a[1].n || b[1].at - a[1].at)
    .slice(0, max)
    .map(([id]) => id)
}

/** Ids run most recently, newest first. */
export function recentIds(map, max = 3) {
  return Object.entries(map ?? {})
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, max)
    .map(([id]) => id)
}

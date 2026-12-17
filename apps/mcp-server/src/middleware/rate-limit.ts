// Fixed-window limits per address, in memory, for the requests that arrive before anyone is identified (registration, sign-in, tokens, bad credentials).
// The per-connection limit on authenticated MCP requests lives in the database (mcp_srv_authenticate), so it holds across restarts and instances.
export function createRateLimiter(limit: number, windowMs = 60_000, now: () => number = Date.now) {
  const hits = new Map<string, { start: number; count: number }>()
  const entry = (key: string) => {
    const t = now()
    let e = hits.get(key)
    if (!e || t - e.start >= windowMs) {
      // Bounded memory: drop finished windows before the map can grow without limit.
      if (hits.size >= 10_000) {
        for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k)
        if (hits.size >= 10_000) hits.clear()
      }
      e = { start: t, count: 0 }
      hits.set(key, e)
    }
    return e
  }
  const retryAfter = (start: number) => Math.max(1, Math.ceil((start + windowMs - now()) / 1000))
  return {
    /** Counts one request. */
    hit(key: string): { allowed: boolean; retryAfter: number } {
      const e = entry(key)
      e.count++
      return { allowed: e.count <= limit, retryAfter: retryAfter(e.start) }
    },
    /** Has this key already used up its window? Counts nothing. */
    blocked(key: string): { allowed: boolean; retryAfter: number } {
      const e = entry(key)
      return { allowed: e.count < limit, retryAfter: retryAfter(e.start) }
    },
  }
}

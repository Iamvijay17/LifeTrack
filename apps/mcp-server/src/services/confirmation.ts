// Two-step confirmation for changes to money. The first call saves nothing and returns a preview with a token; the second call, with the same arguments
// and that token, saves. The token is bound to the person, the tool, the exact change and a short lifetime, and works once. It guarantees that a preview
// came first, not that a person saw it: a client that never asks can make both calls, so write access is what really grants the change.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const TTL_MS = 5 * 60_000

const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`
      : JSON.stringify(v ?? null)

export function createConfirmations(secret?: string, now: () => number = Date.now) {
  // Derived from the server's signing secret when there is one, so any instance can verify what another one issued.
  const key = secret ? createHmac('sha256', secret).update('lifetrack-mcp-confirm').digest() : randomBytes(32)
  const used = new Map<string, number>()
  const mac = (parts: unknown[], exp: number) => createHmac('sha256', key).update(canonical([...parts, exp])).digest('base64url')

  return {
    issue(userId: string, tool: string, change: unknown): string {
      const exp = now() + TTL_MS
      // A random part keeps two identical requests (two equal expenses) from sharing a token.
      const nonce = randomBytes(9).toString('base64url')
      return `${exp}.${nonce}.${mac([userId, tool, change, nonce], exp)}`
    },
    /** Returns false for a token that is wrong, expired, already used, or for a different change. */
    use(token: string, userId: string, tool: string, change: unknown): boolean {
      const [expText, nonce, sig] = token.split('.')
      const exp = Number(expText)
      if (!nonce || !sig || !Number.isFinite(exp) || exp < now() || used.has(token)) return false
      const expected = Buffer.from(mac([userId, tool, change, nonce], exp))
      const given = Buffer.from(sig)
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false
      for (const [t, e] of used) if (e < now()) used.delete(t)
      used.set(token, exp)
      return true
    },
  }
}
export type Confirmations = ReturnType<typeof createConfirmations>

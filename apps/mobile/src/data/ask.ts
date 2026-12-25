import { toAppError } from '@lifetrack/data'
import type { Connection } from './connection'

export interface Opts { signal?: AbortSignal }

/** What a request that was given up on fails with: the same as one that found no connection. */
export const noAnswer = () => toAppError(new TypeError('fetch failed: no answer in time'))

/**
 * `work`, given up when the server stays out of reach. The library goes on trying for up to 40 seconds, and a screen can say so earlier: after 3 when that was
 * known from the start, after 10 when the connection went meanwhile. The work itself is not cut off. If it gets through after all, the connection is back, and
 * what failed for want of one is asked for again (client.ts).
 */
export async function whileReachable<T>(connection: Pick<Connection, 'isDown' | 'subscribe'>, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let off = () => {}
  const gone = new Promise<never>((_, reject) => {
    const giveUpIn = (ms: number) => {
      clearTimeout(timer)
      if (connection.isDown()) timer = setTimeout(() => reject(noAnswer()), ms)
    }
    giveUpIn(3_000)
    off = connection.subscribe(() => giveUpIn(10_000))
  })
  try {
    return await Promise.race([work, gone])
  } finally {
    clearTimeout(timer)
    off()
  }
}

/** One request, given up after `ms`: a connection can die without a word, and nothing else would ever end the wait. That counts as no connection. */
export async function ask<T>(connection: Connection, ms: number, send: (opts: Opts) => Promise<T>): Promise<T> {
  const cut = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(noAnswer()); cut.abort() }, ms)
  })
  try {
    const out = await Promise.race([send({ signal: cut.signal }), late])
    connection.reached()
    return out
  } catch (raw) {
    const e = toAppError(raw)
    if (e.isNetwork) connection.lost()
    else connection.reached()
    throw e
  } finally {
    clearTimeout(timer)
  }
}

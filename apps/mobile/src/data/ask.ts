import { toAppError } from '@lifetrack/data'
import type { Connection } from './connection'

export interface Opts { signal?: AbortSignal }

/** What a request that was given up on fails with: the same as one that found no connection. */
export const noAnswer = () => toAppError(new TypeError('fetch failed: no answer in time'))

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

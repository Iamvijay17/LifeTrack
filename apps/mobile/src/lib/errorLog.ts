// Errors nobody expected. Each is written down on this phone at once, because the app may be about to end, and goes to the error log of the database (System
// Health on the web) as soon as someone is signed in and there is a connection. Every device dependency is injected; the wiring is in ./errors.ts.
import { describeError, errorKey } from '@lifetrack/data/errorReport'

export interface ErrorReport { category: string; message: string; stack: string; route: string }
interface Storage { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void>; removeItem: (key: string) => Promise<void> }
/** Resolves to false when the report is worth sending again later. */
export type SendReport = (report: ErrorReport) => Promise<boolean>

const KEY = 'lifetrack:errors'
const MAX = 10 // different ones since the start of the app, and as many kept

export function createErrorLog(storage: Storage) {
  const seen = new Set<string>()
  let route = ''
  let send: SendReport | null = null
  let chain: Promise<unknown> = Promise.resolve()
  const serial = (fn: () => Promise<void>): Promise<void> => { const run = chain.then(fn, fn).catch(() => {}); chain = run; return run }
  const read = async (): Promise<ErrorReport[]> => {
    try { const kept: unknown = JSON.parse((await storage.getItem(KEY)) ?? '[]'); return Array.isArray(kept) ? kept : [] } catch { return [] }
  }

  const flush = () => serial(async () => {
    if (!send) return
    const kept = await read()
    const left: ErrorReport[] = []
    for (const r of kept) if (!send || !(await send(r))) left.push(r)
    if (left.length === kept.length) return
    await (left.length ? storage.setItem(KEY, JSON.stringify(left)) : storage.removeItem(KEY))
  })

  return {
    /** Where the person is, without what the page is about: `(app)/module/notes`. */
    at: (where: string) => { route = where },
    /** Writes an error down and sends it when that is possible. `written` resolves once it is safe on this phone. Null for one that is known since the app was started. */
    report: (error: unknown, where = route): { written: Promise<void> } | null => {
      const r = describeError('frontend', error, where)
      if (!r || seen.has(errorKey(r)) || seen.size >= MAX) return null
      seen.add(errorKey(r))
      const written = serial(async () => { await storage.setItem(KEY, JSON.stringify([...(await read()), r].slice(-MAX))) })
      void flush()
      return { written }
    },
    /** From now on reports can be sent; those that waited go at once. */
    sendWith: (fn: SendReport | null) => { send = fn; return flush() },
    /** Signed out: what was not sent goes. The words of an error can hold something of that person's, and the next one would send it. */
    wipe: () => { send = null; return serial(() => storage.removeItem(KEY)) },
  }
}
export type ErrorLog = ReturnType<typeof createErrorLog>

const WRITE_MS = 1000
/**
 * What happens to an error that nothing caught: in the answer to a tap, in a timer, in what the phone told the app. (One while drawing goes to ui/ScreenError.)
 * React Native would end the app for it. But the page is still whole, so the app stays open and says that something did not work. Only before the first page
 * is there, there is nothing to go on with, and the app ends as Android is used to it; the error is written down first.
 */
export function createErrorHandler(d: { log: ErrorLog; isShown: () => boolean; tell: () => void; end: (error: unknown, isFatal?: boolean) => void }) {
  return (error: unknown, isFatal?: boolean) => {
    const report = d.log.report(error)
    if (!isFatal) d.end(error, false) // it only writes to Android's log
    else if (!d.isShown()) void Promise.race([report?.written, new Promise((r) => setTimeout(r, WRITE_MS))]).then(() => d.end(error, true))
    else if (report) d.tell() // once for each error: a timer could throw the same every second
  }
}

/** A promise nobody waited for, such as a link that could not be opened. Not worth telling: no answer from the server (the app says so itself). */
export const isLostConnection = (error: unknown) => /network request failed|failed to fetch|aborted|timed? ?out/i.test(String((error as { message?: unknown } | null)?.message ?? error))

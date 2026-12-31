// Sends unexpected errors to the database's error log (System Health shows them to administrators). Deliberately small:
//   * one row per distinct error on the server (a counter, not a copy per occurrence), and at most 20 reports per person per 10 minutes there;
//   * here, the same error is sent once per page load and at most 10 distinct errors per load.
// What a report holds: @lifetrack/data/errorReport.
import { describeError, errorKey, sendErrorReport } from '@lifetrack/data/errorReport'
import { supabase } from '@/lib/supabase'
import { isDemo } from '@/services/demo'

const sent = new Set()
const MAX_PER_LOAD = 10
const RELEASE = String(import.meta.env?.VITE_APP_VERSION ?? '')

export function reportError(category, error, route = typeof location === 'undefined' ? '' : location.pathname) {
  try {
    if (!supabase || isDemo()) return
    const report = describeError(category, error, route)
    if (!report || sent.has(errorKey(report)) || sent.size >= MAX_PER_LOAD) return
    sent.add(errorKey(report))
    void sendErrorReport(supabase, report, RELEASE)
  } catch {
    /* reporting must never cause an error */
  }
}

let installed = false
export function installErrorReporting() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (e) => {
    if (e.message === 'ResizeObserver loop completed with undelivered notifications.') return // harmless browser noise
    reportError('frontend', e.error ?? e.message)
  })
  window.addEventListener('unhandledrejection', (e) =>
    reportError(e.reason?.name === 'TypeError' && /fetch|network/i.test(e.reason?.message ?? '') ? 'network' : 'frontend', e.reason),
  )
}

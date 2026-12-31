import { useEffect } from 'react'
import { sendErrorReport } from '@lifetrack/data/errorReport'
import { appVersion } from '../features/smart/useBannerSource'
import { errorLog } from '../lib/errors'
import { supabase } from '../lib/supabase'

/** Sends the errors that were written down on this phone, also before the app ended, and tells the log which page is open. Only a signed-in person can report. */
export function ErrorReports({ route }: { route: string }) {
  useEffect(() => { errorLog.at(route) }, [route])
  useEffect(() => {
    if (!supabase) return
    const client = supabase
    void errorLog.sendWith((report) => sendErrorReport(client, report, `phone ${appVersion()}`))
    return () => { void errorLog.sendWith(null) }
  }, [])
  return null
}

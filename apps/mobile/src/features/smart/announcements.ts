import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../providers/AuthProvider'

// The product news, offers and notices kept in the `announcements` table (migration 0037), the same rows the web app shows. Everyone signed in can
// read the live ones; only a platform administrator writes them (row-level security). Without a Supabase project, or before the migration has been run,
// there are simply none, and the app is exactly as it was.
const REFRESH_MS = 10 * 60_000
/** A row of that table. The banner engine looks at every field itself (announcementBanner), so nothing is promised here but that it is a row. */
export type Announcement = Record<string, unknown>

/** The live announcements, or [] when there is nothing to ask (no project, table missing, offline). Never throws: banners are never worth an error. */
export async function fetchAnnouncements(client = supabase): Promise<Announcement[]> {
  if (!client) return []
  try {
    const { data, error } = await client.from('announcements').select('*').or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`).order('priority', { ascending: false }).limit(50)
    return error ? [] : (data ?? [])
  } catch { return [] }
}

/** Be told when an announcement is added, changed or removed. Returns the function that stops listening. */
export function subscribeAnnouncements(onChange: () => void, client = supabase) {
  if (!client) return () => {}
  const channel = client.channel('announcements-live').on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, onChange).subscribe()
  return () => { void client.removeChannel(channel) }
}

/** The announcements for this person, kept fresh: on start, when the app returns to the foreground, every ten minutes and the moment one changes. */
export function useAnnouncements() {
  const { session } = useAuth()
  const id = session?.user?.id ?? null
  const [rows, setRows] = useState<Announcement[]>([])
  useEffect(() => {
    if (!id) { setRows([]); return }
    let alive = true
    const load = () => fetchAnnouncements().then((r) => { if (alive) setRows((prev) => (JSON.stringify(prev) === JSON.stringify(r) ? prev : r)) })
    void load()
    const timer = setInterval(load, REFRESH_MS)
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void load() })
    const off = subscribeAnnouncements(load)
    return () => { alive = false; clearInterval(timer); sub.remove(); off() }
  }, [id])
  return rows
}

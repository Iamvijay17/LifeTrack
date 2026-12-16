import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { isDemo } from '@/services/demo'
import { useAuth } from '@/hooks/useAuth'
import { toAppError } from '@/services/errors'

// Announcements: the product news, offers and notices kept in the `announcements` table (migration 0037). Everyone signed in can read the live ones;
// only a platform administrator can write them (row-level security, not this file). Without a Supabase project (the in-browser dev backend), in demo
// mode, or before the migration has been run, there are simply none: the app is exactly as it was.
const REFRESH_MS = 10 * 60_000

/** The live announcements, or [] when there is nothing to ask (no project, demo, table missing, offline). Never throws: banners are never worth an error. */
export async function fetchAnnouncements(client = supabase) {
  if (!client || isDemo()) return []
  const { data, error } = await client
    .from('announcements')
    .select('*')
    .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
    .order('priority', { ascending: false })
    .limit(50)
  return error ? [] : (data ?? [])
}

/** Be told when an announcement is added, changed or removed. Returns the function that stops listening. */
export function subscribeAnnouncements(onChange, client = supabase) {
  if (!client || isDemo()) return () => {}
  const channel = client
    .channel('announcements-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, onChange)
    .subscribe()
  return () => void client.removeChannel(channel)
}

/** The announcements for this person, kept fresh: on start, on focus, every ten minutes and the moment one changes. */
export function useAnnouncements() {
  const { user } = useAuth()
  const id = user?.id ?? null
  const [rows, setRows] = useState([])
  useEffect(() => {
    if (!id) return setRows([])
    let alive = true
    const load = () =>
      fetchAnnouncements()
        .then((r) => alive && setRows((prev) => (JSON.stringify(prev) === JSON.stringify(r) ? prev : r)))
        .catch(() => {})
    void load()
    const timer = setInterval(load, REFRESH_MS)
    window.addEventListener('focus', load)
    const off = subscribeAnnouncements(load)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
      off()
    }
  }, [id])
  return rows
}

// ------------------------------------------------------------------------------------------------------------------ administration
const must = ({ data, error }) => {
  if (error) throw toAppError(error)
  return data
}
const requireClient = () => {
  if (!supabase || isDemo()) throw new Error('Announcements need a LifeTrack account on a Supabase project.')
  return supabase
}
const COLUMNS = [
  'key',
  'kind',
  'severity',
  'title',
  'body',
  'icon',
  'illustration',
  'cta_primary',
  'cta_secondary',
  'dismissible',
  'dismiss_days',
  'priority',
  'starts_at',
  'ends_at',
  'audience',
  'max_impressions',
  'cooldown_hours',
  'enabled',
]
const only = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => COLUMNS.includes(k)))

/** Every announcement, for the administrator who manages them (the database shows everyone else only what is live). */
export const listAllAnnouncements = async (client = requireClient()) =>
  must(await client.from('announcements').select('*').order('created_at', { ascending: false }).limit(200)) ?? []
export const saveAnnouncement = async (row, id, client = requireClient()) =>
  must(
    await (id ? client.from('announcements').update(only(row)).eq('id', id) : client.from('announcements').insert(only(row)))
      .select()
      .single(),
  )
export const setAnnouncementEnabled = async (id, enabled, client = requireClient()) =>
  must(await client.from('announcements').update({ enabled }).eq('id', id).select().single())
export const deleteAnnouncement = async (id, client = requireClient()) =>
  void must(await client.from('announcements').delete().eq('id', id))

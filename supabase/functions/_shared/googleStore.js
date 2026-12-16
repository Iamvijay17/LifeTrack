// The database operations the Google functions need, over a service-role Supabase client. Kept out of index.ts so both functions share it and the
// tests can replace it with a fake. Every function takes the user id explicitly: nothing here reads "the current user".
export function googleStore(sb) {
  const must = (r) => {
    if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code })
    return r.data
  }
  return {
    /** Is THIS session locked out by the app lock? Answered by the same database function the passkey functions use (0012). */
    getLock: async (userId, sessionId) => {
      const r = await sb.rpc('pk_status', { p_user: userId, p_session: sessionId })
      // A project without 0012 has no app lock at all. Any other failure is thrown: unknown must not mean open.
      if (r.error && ['PGRST202', '42883'].includes(r.error.code)) return { locked: false, scope: 'app' }
      const status = must(r)
      if (!status.app_lock_enabled || status.unlocked) return { locked: false, scope: 'app' }
      const sec = await sb.from('user_security').select('*').eq('user_id', userId).maybeSingle()
      return { locked: true, scope: must(sec)?.lock_scope ?? 'app' } // before 0015 there is no lock_scope: the whole-app lock
    },
    getToken: async (userId, provider) => must(await sb.from('integration_tokens').select('*').eq('user_id', userId).eq('provider', provider).maybeSingle()),
    saveToken: async (userId, provider, t) => must(await sb.from('integration_tokens').upsert({ user_id: userId, provider, ...t }, { onConflict: 'user_id,provider' })),
    saveAccessToken: async (userId, provider, access_token, access_expires_at) =>
      must(await sb.from('integration_tokens').update({ access_token, access_expires_at }).eq('user_id', userId).eq('provider', provider)),
    deleteToken: async (userId, provider) => must(await sb.from('integration_tokens').delete().eq('user_id', userId).eq('provider', provider)),
    getIntegration: async (userId, provider) => must(await sb.from('integrations').select('*').eq('user_id', userId).eq('provider', provider).maybeSingle()),
    setIntegration: async (userId, provider, patch) =>
      must(await sb.from('integrations').upsert({ user_id: userId, provider, ...patch }, { onConflict: 'user_id,provider' })),
    deleteIntegration: async (userId, provider) => must(await sb.from('integrations').delete().eq('user_id', userId).eq('provider', provider)),
    /** How many events of `kind` this person has had since `sinceIso` (head-only count; served by integration_events_user_idx). */
    countEvents: async (userId, kind, sinceIso) => {
      const r = await sb.from('integration_events').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', kind).gte('created_at', sinceIso)
      if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code })
      return r.count ?? 0
    },
    addEvent: async (userId, provider, kind, message) => must(await sb.from('integration_events').insert({ user_id: userId, provider, kind, message: String(message).slice(0, 300) })),
    getTimezone: async (userId) => (must(await sb.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()))?.timezone,
    // Events starting in the window, plus every repeating series that began earlier (it still has occurrences inside the window).
    listCalendarEvents: async (userId, from, to) =>
      must(
        await sb.from('calendar_events').select('*').eq('user_id', userId)
          .or(`and(starts_at.gte.${from},starts_at.lt.${to}),and(rrule.not.is.null,starts_at.lt.${to})`)
          .order('starts_at').limit(2500),
      ),
    insertCalendarEvents: async (userId, rows) => must(await sb.from('calendar_events').insert(rows.map((r) => ({ user_id: userId, ...r }))).select('id')),
    insertCalendarEvent: async (userId, row) => must(await sb.from('calendar_events').insert({ user_id: userId, ...row }).select().single()),
    updateCalendarEvent: async (userId, id, patch) => must(await sb.from('calendar_events').update(patch).eq('user_id', userId).eq('id', id)),
  }
}

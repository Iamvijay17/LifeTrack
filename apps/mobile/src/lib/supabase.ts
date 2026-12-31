import * as SecureStore from 'expo-secure-store'
import * as Linking from 'expo-linking'
import { createSupabaseAdapter, createSupabaseAuth, createSupabaseClient, hasCredentials } from '@lifetrack/data'
import { connection } from '../data/connection'
import { createChunkedStorage, remembering } from './chunkedStorage'
import { createStoredSession } from './storedSession'

// PUBLIC values only (inlined at build time). Authorisation is enforced by Row Level Security, never by the client.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY

export const isConfigured = hasCredentials(url, anonKey)

/** The session lives in the OS keychain/keystore (chunked: sessions exceed SecureStore's per-value limit). */
const storage = remembering(createChunkedStorage(SecureStore))

/** Every request goes through here, so the app knows at once when one gets no answer (data/connection.ts). */
const send = connection.watched((input, init) => fetch(input, init))

export const supabase = isConfigured
  ? createSupabaseClient({
      url: url!,
      anonKey: anonKey!,
      auth: { storage, detectSessionInUrl: false, flowType: 'pkce' },
      // Labels database requests so the audit history can say they came from the phone (native fetch is not bound by browser CORS rules).
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          if (!href.includes('/rest/v1/')) return send(input, init)
          const headers = new Headers(init?.headers)
          headers.set('x-lifetrack-source', 'mobile')
          return send(input, { ...init, headers })
        },
      },
    })
  : null

/** The sign-in on this phone without waiting for the library, which first renews one that has run out. */
export const storedSession = supabase ? createStoredSession(supabase, storage) : null

export const authService = supabase
  ? createSupabaseAuth(supabase, {
      signUp: () => Linking.createURL('auth-callback'),
      passwordReset: () => Linking.createURL('reset-password'),
    }, {
      // Checks the current password when it is changed. It keeps nothing: signing in with the real one would replace the session, and the app lock is bound to that.
      verifierClient: () => createSupabaseClient({ url: url!, anonKey: anonKey!, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: send } }),
    })
  : null

export const db = supabase ? createSupabaseAdapter(supabase) : null

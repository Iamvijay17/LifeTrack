import * as SecureStore from 'expo-secure-store'
import * as Linking from 'expo-linking'
import { createSupabaseAdapter, createSupabaseAuth, createSupabaseClient, hasCredentials } from '@lifetrack/data'
import { connection } from '../data/connection'
import { createChunkedStorage } from './chunkedStorage'

// PUBLIC values only (inlined at build time). Authorisation is enforced by Row Level Security, never by the client.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY

export const isConfigured = hasCredentials(url, anonKey)

/** Every request goes through here, so the app knows at once when one gets no answer (data/connection.ts). */
const send = connection.watched((input, init) => fetch(input, init))

export const supabase = isConfigured
  ? createSupabaseClient({
      url: url!,
      anonKey: anonKey!,
      // Session lives in the OS keychain/keystore (chunked: sessions exceed SecureStore's per-value limit).
      auth: { storage: createChunkedStorage(SecureStore), detectSessionInUrl: false, flowType: 'pkce' },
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

export const authService = supabase
  ? createSupabaseAuth(supabase, {
      signUp: () => Linking.createURL('auth-callback'),
      passwordReset: () => Linking.createURL('reset-password'),
    })
  : null

export const db = supabase ? createSupabaseAdapter(supabase) : null

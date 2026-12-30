import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import { DEFAULT_PREFS, INITIAL_STATE, UpdateError, normalizeVersion, releaseOf, retryAction, shouldAutoCheck, updateReducer, type ReleaseInfo, type UpdatePrefs, type UpdateState } from './core'
import { apkUrl, checkForUpdate, loadPrefs, savePrefs, type KeyValueStore, type UpdateBackend } from './service'
import { supabaseBackend, type SupabaseLike } from './backend'
import { supabase } from '../../lib/supabase'

/** The device-only steps, replaceable in tests. */
export interface UpdateNative {
  download(release: ReleaseInfo, signedUrl: string, onProgress: (received: number, total: number | null) => void): Promise<string>
  install(fileUri: string): Promise<void>
}

export interface AppUpdateValue {
  /** False on iOS and web: the APK update is Android only. */
  supported: boolean
  installedVersion: string
  state: UpdateState
  prefs: UpdatePrefs
  checkNow(): void
  download(): void
  install(): void
  retry(): void
  setAutoCheck(on: boolean): void
}

const Ctx = createContext<AppUpdateValue | null>(null)

export interface AppUpdateProviderProps {
  children: ReactNode
  /** Everything below is for tests; the app uses the real thing. */
  platform?: string
  installedVersion?: string
  backend?: UpdateBackend
  storage?: KeyValueStore
  native?: UpdateNative
  now?: () => number
  /** How long after the app opens the once-a-day automatic check waits, so it does not share the phone's network with the first screen's data. */
  autoCheckDelayMs?: number
}

const realNative = (): UpdateNative => {
  // Loaded on first use: the native modules do not exist on web or in the test runner.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  const n = require('./native') as typeof import('./native')
  return { download: n.downloadApk, install: n.openInstaller }
}

/** The first screen's tables are about twenty requests; the update check is not needed for the app to be usable. */
export const AUTO_CHECK_DELAY_MS = 10_000

let shared: UpdateBackend | null = null
/** One backend for the app, so the provider's callbacks keep their identity between renders. */
const defaultBackend = () => (shared ??= supabaseBackend(supabase as unknown as SupabaseLike))
const appVersion = () => normalizeVersion(Constants.expoConfig?.version) ?? ''
const asUpdateError = (e: unknown, fallback: 'download' | 'install'): UpdateError => (e instanceof UpdateError ? e : new UpdateError(fallback))

/**
 * One update state for the whole signed-in app, so the More card, the screen and the once-a-day check on start agree.
 * The automatic check is silent: a failure (offline, rate limit) shows nothing and does not count as a check.
 */
export function AppUpdateProvider({ children, platform = Platform.OS, installedVersion = appVersion(), backend = defaultBackend(), storage = AsyncStorage, native, now = Date.now, autoCheckDelayMs = AUTO_CHECK_DELAY_MS }: AppUpdateProviderProps) {
  const supported = platform === 'android'
  const [state, dispatch] = useReducer(updateReducer, INITIAL_STATE)
  const [prefs, setPrefs] = useState<UpdatePrefs>(DEFAULT_PREFS)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const stateRef = useRef(state)
  stateRef.current = state
  const nativeRef = useRef<UpdateNative | null>(native ?? null)
  const getNative = () => (nativeRef.current ??= realNative())
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const writePrefs = useCallback((next: UpdatePrefs) => { prefsRef.current = next; setPrefs(next); void savePrefs(storage, next) }, [storage])

  const runCheck = useCallback(async (silent: boolean) => {
    const phase = stateRef.current.phase
    if (!supported || phase === 'checking' || phase === 'downloading') return
    dispatch({ type: 'check_start' })
    try {
      const outcome = await checkForUpdate(installedVersion, backend)
      if (!mounted.current) return
      writePrefs({ ...prefsRef.current, lastCheckedAt: now() })
      dispatch({ type: 'check_done', outcome })
    } catch (e) {
      if (!mounted.current) return
      const error = e instanceof UpdateError ? e : new UpdateError('bad_response')
      // A silent check that failed goes back to where it was: no error banner for something the person did not ask for.
      // The exception is an account that may not use updates at all: remembering that lets the More row step aside.
      dispatch(silent && error.kind !== 'not_admin' ? { type: 'reset' } : { type: 'check_failed', error })
    }
  }, [supported, installedVersion, backend, now, writePrefs])

  const install = useCallback(async () => {
    const s = stateRef.current
    const fileUri = s.phase === 'ready' || s.phase === 'error' ? s.fileUri : null
    if (!fileUri) return
    dispatch({ type: 'install_retry' })
    try {
      await getNative().install(fileUri)
    } catch (e) {
      if (mounted.current) dispatch({ type: 'install_failed', error: asUpdateError(e, 'install') })
    }
  }, [])

  const download = useCallback(async () => {
    const s = stateRef.current
    const release = releaseOf(s)
    if (!release || s.phase === 'downloading' || s.phase === 'checking') return
    dispatch({ type: 'download_start' })
    try {
      const url = await apkUrl(release, backend)
      if (!mounted.current) return
      const fileUri = await getNative().download(release, url, (received, total) => { if (mounted.current) dispatch({ type: 'download_progress', received, total }) })
      if (!mounted.current) return
      dispatch({ type: 'download_done', fileUri })
      try { await getNative().install(fileUri) } catch (e) { if (mounted.current) dispatch({ type: 'install_failed', error: asUpdateError(e, 'install') }) }
    } catch (e) {
      if (mounted.current) dispatch({ type: 'download_failed', error: asUpdateError(e, 'download') })
    }
  }, [backend])

  // Settings first, then at most one automatic check per day.
  useEffect(() => {
    if (!supported) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    void loadPrefs(storage).then((saved) => {
      if (cancelled) return
      prefsRef.current = saved
      setPrefs(saved)
      if (shouldAutoCheck(saved, now())) timer = setTimeout(() => { if (!cancelled) void runCheck(true) }, autoCheckDelayMs)
    })
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once per app start

  const value = useMemo<AppUpdateValue>(() => ({
    supported, installedVersion, state, prefs,
    checkNow: () => { void runCheck(false) },
    download: () => { void download() },
    install: () => { void install() },
    retry: () => {
      const what = retryAction(stateRef.current)
      if (what === 'download') {
        void download()
      } else if (what === 'install') {
        void install()
      } else {
        void runCheck(false)
      }
    },
    setAutoCheck: (on) => writePrefs({ ...prefsRef.current, autoCheck: on }),
  }), [supported, installedVersion, state, prefs, runCheck, download, install, writePrefs])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAppUpdate(): AppUpdateValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAppUpdate must be used inside <AppUpdateProvider>')
  return v
}

/** Safe version for places that may render outside the provider (tests of other screens). */
export const useOptionalAppUpdate = () => useContext(Ctx)

import { readFileSync } from 'node:fs'
import { IMPORT_TYPES } from '@lifetrack/core/healthImport'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async () => { vi.resetModules(); return (await import('../app.config')).default }
afterEach(() => vi.unstubAllEnvs())

describe('app.config.ts', () => {
  it('uses the agreed identifiers and a runtime version policy, with no OTA update URL', async () => {
    const c: any = await load()
    expect(c.ios.bundleIdentifier).toBe('com.iamvijay.lifetrack')
    expect(c.android.package).toBe('com.iamvijay.lifetrack')
    expect(c.scheme).toBe('lifetrack')
    expect(c.runtimeVersion).toEqual({ policy: 'appVersion' })
    expect(c.updates).toBeUndefined()
  })
  it('lets the Android app open the installer for the in-app update, and keeps iOS out of it', async () => {
    const c: any = await load()
    expect(c.android.permissions).toContain('REQUEST_INSTALL_PACKAGES')
    expect(c.ios.infoPlist).not.toHaveProperty('REQUEST_INSTALL_PACKAGES')
  })
  it('may ring its reminders at their minute (Android 12 and later delay them otherwise)', async () => {
    const c: any = await load()
    expect(c.android.permissions).toEqual(expect.arrayContaining(['USE_EXACT_ALARM', 'SCHEDULE_EXACT_ALARM']))
  })
  it('may read steps, sleep and weight from Health Connect, and nothing else: no writing, no background or older history', async () => {
    const c: any = await load()
    expect(c.android.permissions.filter((p: string) => p.includes('health'))).toEqual(IMPORT_TYPES.map((t) => `android.permission.health.READ_${t.recordType.replace('Session', '').toUpperCase()}`))
    expect(c.plugins).toContainEqual(['expo-build-properties', { android: { minSdkVersion: 26 } }]) // what the Health Connect library needs
  })
  it('only the build for the checks on an emulator may talk to a server without https', async () => {
    const c: any = await load()
    expect(JSON.stringify(c)).not.toContain('usesCleartextTraffic')
    vi.stubEnv('PHONE_TEST_BUILD', '1')
    expect(JSON.stringify(await load())).toContain('"usesCleartextTraffic":true')
    vi.stubEnv('EAS_BUILD_PROFILE', 'production')
    for (const [k, v] of Object.entries({ EAS_PROJECT_ID: 'p', EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon', EXPO_PUBLIC_WEB_URL: 'https://app.example.com' })) vi.stubEnv(k, v)
    await expect(load()).rejects.toThrow(/PHONE_TEST_BUILD/)
    expect(readFileSync(new URL('../../../scripts/release-android.sh', import.meta.url), 'utf8')).toContain('unset PHONE_TEST_BUILD')
  })
  it('explains the health permissions on a page that both ways Android has of asking can open', () => {
    const module = (f: string) => readFileSync(new URL(`../modules/health-rationale/android/src/main/${f}`, import.meta.url), 'utf8')
    const manifest = module('AndroidManifest.xml')
    for (const name of ['androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE', 'android.intent.action.VIEW_PERMISSION_USAGE', 'android.intent.category.HEALTH_PERMISSIONS', 'android.permission.START_VIEW_PERMISSION_USAGE'])
      expect(manifest).toContain(`"${name}"`)
    const text = module('res/values/strings.xml')
    for (const t of IMPORT_TYPES) expect(text).toContain(`${t.label}:`)
  })
  it('sends a save to the server only once: the native part is found by Expo and gives both kinds of fetch their client', () => {
    const module = (f: string) => readFileSync(new URL(`../modules/send-once/${f}`, import.meta.url), 'utf8')
    expect(JSON.parse(module('expo-module.config.json')).platforms).toEqual(['android'])
    const src = 'android/src/main/java/com/iamvijay/lifetrack/sendonce'
    expect(module(`${src}/SendOncePackage.kt`)).toMatch(/setOkHttpClientFactory \{[\s\S]*addInterceptor\(SendOnceInterceptor\)/) // Expo finds it by the end of the file name
    expect(module(`${src}/SendOnceInterceptor.kt`)).toContain('override fun isOneShot() = true')
  })
  it('registers the home screen widget under the name the code draws to, and starts from an entry file that loads its background handler', async () => {
    const c: any = await load()
    const [, options] = c.plugins.find((p: any) => Array.isArray(p) && p[0] === 'react-native-android-widget')
    const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8')
    expect(options.widgets.map((w: any) => w.name)).toEqual([/WIDGET_NAME = '(\w+)'/.exec(read('../src/features/widget/index.ts'))![1]])
    expect(JSON.parse(read('../package.json')).main).toBe('index.ts')
    expect(read('../index.ts')).toMatch(/import 'expo-router\/entry'[\s\S]*features\/widget\/register/)
  })
  it('a link opens its page also after Android has ended the app: MainActivity keeps the newest link, and a changed template stops the build', async () => {
    expect(((await load()) as any).plugins).toContain('./plugins/withOpenedLink.js')
    const { addTo } = (await import('../plugins/withOpenedLink.js')).default as unknown as { addTo: (code: string) => string }
    const activity = addTo('class MainActivity : ReactActivity() {\n  override fun onCreate() {}\n}')
    expect(activity).toMatch(/onNewIntent\(intent: android\.content\.Intent\) \{\s+setIntent\(intent\)[^\n]*\s+super\.onNewIntent\(intent\)/)
    expect(addTo(activity)).toBe(activity)
    expect(() => addTo('class MainActivity : SomethingElse() {}')).toThrow(/looks different/)
  })
  it('only ever reads PUBLIC values into the bundle', async () => {
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'https://x.supabase.co'); vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'anon'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'SERVICE-SECRET')
    const c: any = await load()
    expect(JSON.stringify(c)).not.toContain('SERVICE-SECRET')
    expect(c.extra.supabaseUrl).toBe('https://x.supabase.co')
  })
  it('development and preview builds do not require production settings', async () => {
    vi.stubEnv('EAS_BUILD_PROFILE', 'preview')
    await expect(load()).resolves.toBeTruthy()
  })
  it.each(['EAS_PROJECT_ID', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_WEB_URL'])('a production build fails without %s', async (missing) => {
    const all: Record<string, string> = { EAS_PROJECT_ID: 'p', EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon', EXPO_PUBLIC_WEB_URL: 'https://app.example.com' }
    vi.stubEnv('EAS_BUILD_PROFILE', 'production')
    for (const [k, v] of Object.entries(all)) vi.stubEnv(k, k === missing ? '' : v)
    await expect(load()).rejects.toThrow(missing)
  })
  it('no build takes a secret key for the public one, whoever makes it', async () => {
    const jwt = (role: string) => `h.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.s`
    for (const secret of ['sb_secret_abcdef', jwt('service_role')]) {
      vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', secret)
      await expect(load()).rejects.toThrow(/secret key/)
    }
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', jwt('anon'))
    await expect(load()).resolves.toBeTruthy()
  })
  it('a production build succeeds with everything set, and refuses a secret key in the public slot', async () => {
    vi.stubEnv('EAS_BUILD_PROFILE', 'production'); vi.stubEnv('EAS_PROJECT_ID', 'p'); vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'https://x.supabase.co'); vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'anon'); vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'https://app.example.com')
    await expect(load()).resolves.toBeTruthy()
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'sb_secret_abcdef')
    await expect(load()).rejects.toThrow(/secret key/)
  })
})

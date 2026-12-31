import type { ExpoConfig } from 'expo/config'

// Only PUBLIC values are read here (EXPO_PUBLIC_*). Never put a service-role key in a client app.
const IOS_BUNDLE_ID = process.env.APP_IOS_BUNDLE_ID ?? 'com.iamvijay.lifetrack'
const ANDROID_PACKAGE = process.env.APP_ANDROID_PACKAGE ?? 'com.iamvijay.lifetrack'
const EAS_PROJECT_ID_FALLBACK = '71dc873a-64a1-49a8-bc56-6a0500fe5355'
const BRAND = '#8B5CF6'
const DARK = '#09090B'

// A production build without the EAS project id would ship an app that can never obtain push tokens. Fail the build instead.
if (process.env.EAS_BUILD_PROFILE === 'production') {
  for (const name of ['EAS_PROJECT_ID', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_WEB_URL']) {
    if (!process.env[name]) throw new Error(`${name} is not set for the production build (see docs/NATIVE.md).`)
  }
  if (process.env.PHONE_TEST_BUILD) throw new Error('PHONE_TEST_BUILD is for the checks on an emulator, never for a production build.')
}
// Everybody can read what is in an app. This looks at every build: the release from GitHub is not made by EAS and has no profile.
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? ''
if (/service[_-]?role|sb_secret_/i.test(key) || jwtRole(key) === 'service_role') throw new Error('A secret key was supplied as the public Supabase key.')

// A legacy Supabase key is a JWT: its role is inside the base64 payload, so "service_role" never shows in the plain text of the key.
function jwtRole(token: string): string | null {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')).role ?? null
  } catch {
    return null
  }
}

const config: ExpoConfig = {
  name: 'LifeTrack',
  slug: 'lifetrack',
  scheme: 'lifetrack',
  version: '2.9.83',
  // Native-compatibility fingerprint. Over-the-air JS updates are NOT enabled (no expo-updates yet): every change ships through a store build.
  runtimeVersion: { policy: 'appVersion' },
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  backgroundColor: DARK,
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: IOS_BUNDLE_ID,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: ANDROID_PACKAGE,
    softwareKeyboardLayoutMode: 'resize',
    // The in-app update (More > App updates) hands the downloaded APK to Android's installer, which needs this permission.
    // The health permissions are read-only and asked for one by one, only when the person connects Health Connect (Sleep & Health > Health Connect).
    // The page Android shows for "why does this app want this" is in modules/health-rationale.
    // Exact alarms: without them Android 12 and later give a reminder up to three quarters of its waiting time late (an hour at most). A calendar and reminder app
    // may have USE_EXACT_ALARM without asking (Android 13 and later); Android 12 knows only the other one, and allows it from the start.
    permissions: ['USE_EXACT_ALARM', 'SCHEDULE_EXACT_ALARM', 'REQUEST_INSTALL_PACKAGES', 'android.permission.health.READ_STEPS', 'android.permission.health.READ_SLEEP', 'android.permission.health.READ_WEIGHT'],
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', monochromeImage: './assets/adaptive-icon-monochrome.png', backgroundColor: DARK },
    // FCM credentials for Android push. Supplied as an EAS *file* secret (GOOGLE_SERVICES_JSON); never committed.
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    // Fingerprint / face unlock for the app lock. iOS refuses a biometric-protected Keychain item without NSFaceIDUsageDescription; Android needs USE_BIOMETRIC.
    ['expo-local-authentication', { faceIDPermission: 'LifeTrack uses Face ID to unlock the app, so you do not have to type your PIN.' }],
    'expo-dev-client',
    './plugins/withOpenedLink.js', // a link opens its page also after Android has ended the app in the background
    // Health Connect's client library needs Android 8 (API 26); Expo's own minimum is 24.
    // PHONE_TEST_BUILD is only set for the checks on an emulator (e2e/), whose server is a local Supabase without https. A release never has it.
    ['expo-build-properties', { android: { minSdkVersion: 26, ...(process.env.PHONE_TEST_BUILD ? { usesCleartextTraffic: true } : {}) } }],
    ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 180, resizeMode: 'contain', backgroundColor: '#FAFAFA', dark: { image: './assets/splash-icon.png', backgroundColor: DARK } }],
    ['expo-notifications', { icon: './assets/notification-icon.png', color: BRAND, defaultChannel: 'reminders' }],
    // The home screen widget (src/features/widget, docs/ANDROID_WIDGET.md). `name` is also the Java class and the name the code draws to: renaming it removes the
    // widget from everyone's home screen. 30 minutes is the shortest period Android allows.
    ['react-native-android-widget', {
      widgets: [{
        name: 'TodayWidget', label: 'LifeTrack today', description: 'Tasks, habits, water, Life Score and streak. Tick things off without opening the app.',
        minWidth: '250dp', minHeight: '140dp', targetCellWidth: 4, targetCellHeight: 3, resizeMode: 'horizontal|vertical', updatePeriodMillis: 30 * 60 * 1000,
      }],
    }],
  ],
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    // Created by `eas init`; push tokens need it. Not a secret, so the committed id is the fallback for local/dev builds.
    eas: { projectId: process.env.EAS_PROJECT_ID ?? EAS_PROJECT_ID_FALLBACK },
  },
}
export default config

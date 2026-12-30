import { Linking, Platform } from 'react-native'
import type { HealthConnectNative, Page, Records } from './service'

const PROVIDER = 'com.google.android.apps.healthdata'

/**
 * The Health Connect library, loaded only on Android and only when asked: it throws while loading on iOS and in a build made before it was added, and
 * such a phone must simply see "not available". Null when it cannot be used.
 */
function load(): typeof import('react-native-health-connect') | null {
  if (Platform.OS !== 'android') return null
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  try { return require('react-native-health-connect') } catch { return null }
}

export const native: HealthConnectNative = {
  async availability() {
    const hc = load()
    if (!hc) return 'unsupported'
    const status = await hc.getSdkStatus()
    if (status === hc.SdkAvailabilityStatus.SDK_AVAILABLE) return 'available'
    // Health Connect needs Android 9. Below that there is nothing to install.
    return status === hc.SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED && Number(Platform.Version) >= 28 ? 'install' : 'unsupported'
  },
  initialize: async () => { await load()!.initialize() },
  granted: async () => (await load()!.getGrantedPermissions()).filter((p) => p.accessType === 'read').map((p) => p.recordType),
  request: async (recordTypes) => { await load()!.requestPermission(recordTypes.map((recordType) => ({ accessType: 'read', recordType }))) },
  revoke: async () => { await load()!.revokeAllPermissions() },
  // Health Connect adds up steps itself: where two apps cover the same minutes, only the one ranked higher in its own settings counts.
  steps: async (startMs, endMs) =>
    (await load()!.aggregateRecord({ recordType: 'Steps', timeRangeFilter: { operator: 'between', startTime: new Date(startMs).toISOString(), endTime: new Date(endMs).toISOString() } })).COUNT_TOTAL,
  // The library ties its records to the type asked for in a way TypeScript cannot follow through the choice of two.
  read: async <T extends keyof Records>(recordType: T, startMs: number, endMs: number, pageToken?: string) =>
    (await load()!.readRecords(recordType, { timeRangeFilter: { operator: 'between', startTime: new Date(startMs).toISOString(), endTime: new Date(endMs).toISOString() }, pageToken })) as unknown as Page<Records[T]>,
  openSettings: () => load()?.openHealthConnectSettings(),
  openStore: async () => { await Linking.openURL(`market://details?id=${PROVIDER}`).catch(() => Linking.openURL(`https://play.google.com/store/apps/details?id=${PROVIDER}`)) },
}

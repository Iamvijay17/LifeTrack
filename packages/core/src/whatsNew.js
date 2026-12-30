// "What's new": release notes kept in ONE place, and the rule for when to show them. The newest entry that this app version contains and the
// person has not yet seen is offered once, as a dialog the person can close; closing it records the version so it never returns.
// Pure, shared by the web app and the phone. Add an entry here (newest first) with each release that deserves a mention.
import { DAY_MS, compareVersions } from './banners'

/**
 * Each entry: { version, date, title, highlights: [{ icon, title, body, to? }] }. `to` is an in-app path the highlight's button opens.
 * `platforms` (optional) limits an entry to 'web' or 'mobile'. Keep highlights short: three is a good number.
 */
export const RELEASE_NOTES = Object.freeze([
  {
    version: '2.9.18',
    date: '2026-12-15',
    title: 'Smart banners, announcements and setup help',
    highlights: [
      { icon: 'sparkles', title: 'Setup that finds what is missing', body: 'LifeTrack now tells you exactly which details would make it more useful, and lets you add them in one step.' },
      { icon: 'bell', title: 'One calm banner at a time', body: 'Deadlines, important reminders and announcements share a single slot, and what you dismiss stays dismissed.', to: '/notifications' },
      { icon: 'check', title: 'You decide what you see', body: 'Switch off tips and announcements in Notification preferences. Skipped setup steps are never asked about again.', to: '/notifications' },
    ],
  },
])

/** Entries as stored, newest version first, with every field present and bounded. */
export function releaseNotes(entries = RELEASE_NOTES) {
  return entries
    .filter((e) => e && /^\d+(\.\d+){0,3}$/.test(e.version ?? '') && typeof e.title === 'string' && Array.isArray(e.highlights))
    .map((e) => ({
      version: e.version,
      date: e.date ?? '',
      title: e.title.slice(0, 90),
      platforms: Array.isArray(e.platforms) ? e.platforms : null,
      highlights: e.highlights.slice(0, 5).map((h) => ({ icon: h.icon ?? 'sparkles', title: String(h.title ?? '').slice(0, 70), body: String(h.body ?? '').slice(0, 200), to: typeof h.to === 'string' && /^\/(?![/\\])/.test(h.to) ? h.to : null })),
    }))
    .sort((a, b) => compareVersions(b.version, a.version))
}

/**
 * The release notes to show now, or null.
 *   state    banner state (`whatsnew` = the last version the person saw)
 *   ctx      { appVersion, platform, accountAgeMs, onboardingStatus }
 * Never shown to a brand-new account (everything is new to them), while the guided setup is open, or for a version the app does not contain yet.
 * An account that has never seen any release notes sees only the newest entry, not the whole history.
 * @param {any} state
 * @param {{ appVersion?: string, platform?: string, accountAgeMs?: number, onboardingStatus?: string | null }} [ctx]
 */
export function pendingRelease(state, { appVersion, platform, accountAgeMs = Infinity, onboardingStatus } = {}, entries = RELEASE_NOTES) {
  if (!appVersion || onboardingStatus === 'in_progress' || accountAgeMs < DAY_MS) return null
  const seen = state?.whatsnew ?? ''
  return (
    releaseNotes(entries).find((e) => compareVersions(e.version, appVersion) <= 0 && compareVersions(e.version, seen) > 0 && (!e.platforms || e.platforms.includes(platform))) ?? null
  )
}

/** For a brand-new account: the version to record straight away, so the first update after sign-up is the first one it hears about. */
export const baselineVersion = (appVersion) => (/^\d+(\.\d+){0,3}$/.test(appVersion ?? '') ? appVersion : '')

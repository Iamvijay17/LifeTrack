import type { SyncStatus, Waiting } from '../../data/sync'

// What the app says about changes that are not saved to the account yet: the line under the app, the list, and the questions before leaving.

export const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`
const are = (n: number) => (n === 1 ? 'is' : 'are')
const them = (n: number) => (n === 1 ? 'it' : 'them')

/** The line under the app. Null: everything is saved. */
export function waitingLine(s: SyncStatus): string | null {
  if (!s.total) return null
  const see = `Tap to see ${them(s.total)}.`
  if (s.offline) return `Can’t reach the server. ${changes(s.total)} ${are(s.total)} waiting to be saved. ${see}`
  const asks = s.failed + s.conflicts
  if (asks) return `${changes(asks)} need${asks === 1 ? 's' : ''} your attention. Tap to see ${them(asks)}.`
  return s.sending ? `Saving ${changes(s.total)}…` : `${changes(s.total)} ${are(s.total)} waiting to be saved. ${see}`
}

/** The top of the list. */
export function headline(s: SyncStatus): string {
  if (!s.total) return 'Everything is saved to your account.'
  if (s.offline) return `Can’t reach the server. ${s.total === 1 ? 'Your change is' : 'Your changes are'} kept on this phone and saved when the connection is back and LifeTrack is open.`
  if (s.signIn) return `Your session needs to be refreshed. Sign in again to finish saving.`
  if (s.failed + s.conflicts) return 'Some changes need your attention.'
  return s.sending ? `Saving ${changes(s.total)}…` : `${changes(s.total)} waiting to be saved.`
}

/** Where one change stands. The same words as on the web. */
export function stateOf(e: Waiting, now: number): { label: string; tone: 'warning' | 'danger' | 'neutral' } {
  if (e.status === 'conflict') return { label: 'Needs your choice', tone: 'warning' }
  if (e.status === 'failed') return { label: 'Could not be saved', tone: 'danger' }
  return { label: e.nextAt > now ? 'Waiting to retry' : 'Waiting to sync', tone: 'neutral' }
}

/** Why the person has to choose, and what they can do. */
export function choiceOf(e: Waiting): { why: string; mine: string; theirs: string; byField: boolean } {
  if (e.kind === 'remove') return { why: 'You deleted this without a connection, but it was changed on another device.', mine: 'Delete anyway', theirs: 'Keep it', byField: false }
  if (e.conflict?.reason === 'deleted') return { why: 'You changed this without a connection, but it was deleted on another device.', mine: 'Restore my version', theirs: 'Let it stay deleted', byField: false }
  return { why: 'This was changed on another device while you had no connection. Pick the version to keep.', mine: 'Save my choices', theirs: 'Keep other device', byField: true }
}

/** Before signing out: null when nothing would be left behind. */
export const signOutWarning = (n: number) =>
  n ? { title: `${changes(n)} ${are(n)} not saved yet`, message: `${n === 1 ? 'It stays' : 'They stay'} on this phone, encrypted, and ${n === 1 ? 'is' : 'are'} saved the next time you sign in to this account here.` } : null
/** Before the account is deleted. */
export const deletionWarning = (n: number) => (n ? `${changes(n)} made without a connection ${are(n)} not saved yet. ${n === 1 ? 'It is' : 'They are'} deleted too.` : null)

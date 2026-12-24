import { describe, expect, it } from 'vitest'
import type { SyncStatus, Waiting } from '../src/data/sync'
import { choiceOf, deletionWarning, headline, signOutWarning, stateOf, waitingLine } from '../src/features/sync/words'

const status = (s: Partial<SyncStatus>): SyncStatus => {
  const { waiting = 0, failed = 0, conflicts = 0 } = s
  return { offline: false, sending: false, signIn: false, waiting, failed, conflicts, total: waiting + failed + conflicts, ...s }
}
const entry = (e: Partial<Waiting>) => ({ kind: 'update', status: 'pending', nextAt: 0, ...e }) as Waiting

describe('the line under the app', () => {
  it.each<[string, Partial<SyncStatus>, string | null]>([
    ['nothing waits', {}, null],
    ['nothing waits and there is no connection', { offline: true }, null],
    ['one, without a connection', { offline: true, waiting: 1 }, 'Can’t reach the server. 1 change is waiting to be saved. Tap to see it.'],
    ['some, without a connection', { offline: true, sending: true, waiting: 2, conflicts: 1 }, 'Can’t reach the server. 3 changes are waiting to be saved. Tap to see them.'],
    ['on their way', { sending: true, waiting: 2 }, 'Saving 2 changes…'],
    ['the server has a problem', { waiting: 1 }, '1 change is waiting to be saved. Tap to see it.'],
    ['a question', { waiting: 4, conflicts: 1 }, '1 change needs your attention. Tap to see it.'],
    ['a question and a refusal', { sending: true, waiting: 4, conflicts: 1, failed: 1 }, '2 changes need your attention. Tap to see them.'],
  ])('%s', (_name, s, line) => expect(waitingLine(status(s))).toBe(line))
})

describe('the list', () => {
  it.each<[string, Partial<SyncStatus>, RegExp]>([
    ['all saved', {}, /^Everything is saved to your account\.$/],
    ['no connection', { offline: true, waiting: 1 }, /Your change is kept on this phone and saved when the connection is back and LifeTrack is open/],
    ['no connection, several', { offline: true, waiting: 2 }, /Your changes are kept/],
    ['a sign-in that ran out', { signIn: true, waiting: 1 }, /Sign in again/],
    ['a question', { conflicts: 1, waiting: 1 }, /need your attention/],
    ['on their way', { sending: true, waiting: 1 }, /^Saving 1 change…$/],
    ['a server that has a problem', { waiting: 3 }, /^3 changes waiting to be saved\.$/],
  ])('%s', (_name, s, text) => expect(headline(status(s))).toMatch(text))
  it('says where each change stands', () => {
    expect([entry({}), entry({ nextAt: 20 }), entry({ status: 'failed' }), entry({ status: 'conflict' })].map((e) => stateOf(e, 10).label))
      .toEqual(['Waiting to sync', 'Waiting to retry', 'Could not be saved', 'Needs your choice'])
  })
  it('asks field by field only when both sides still have the row', () => {
    const conflict = (reason: string) => ({ reason, fields: [], server: null, found: 0 })
    expect(choiceOf(entry({ conflict: conflict('changed') }))).toMatchObject({ byField: true, mine: 'Save my choices', theirs: 'Keep other device' })
    expect(choiceOf(entry({ conflict: conflict('deleted') }))).toMatchObject({ byField: false, mine: 'Restore my version', theirs: 'Let it stay deleted' })
    expect(choiceOf(entry({ kind: 'remove', conflict: conflict('changed') }))).toMatchObject({ byField: false, mine: 'Delete anyway', theirs: 'Keep it' })
  })
})

describe('leaving', () => {
  it('says what stays on the phone when signing out, and what is lost with the account; nothing when all is saved', () => {
    expect([signOutWarning(0), deletionWarning(0)]).toEqual([null, null])
    expect(signOutWarning(1)).toEqual({ title: '1 change is not saved yet', message: 'It stays on this phone, encrypted, and is saved the next time you sign in to this account here.' })
    expect(signOutWarning(2)).toEqual({ title: '2 changes are not saved yet', message: 'They stay on this phone, encrypted, and are saved the next time you sign in to this account here.' })
    expect(deletionWarning(1)).toBe('1 change made without a connection is not saved yet. It is deleted too.')
    expect(deletionWarning(3)).toBe('3 changes made without a connection are not saved yet. They are deleted too.')
  })
})

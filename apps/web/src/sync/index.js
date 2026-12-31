// The offline layer's front door. The data store (hooks/store.js) calls into this; screens read `useSyncStatus` and the actions below.
//   enabled     encryption + IndexedDB are available and a user is signed in. Otherwise LifeTrack behaves exactly as before (online only).
//   queueing    a write that fails because the server cannot be reached is kept in the outbox instead of being rolled back.
//   read cache  the last rows of each table, so a page opened before still opens offline.
import { useSyncExternalStore } from 'react'
import { createEngine } from '@lifetrack/data/offlineEngine'
import { isNotInstalled, isSessionEnded } from '@lifetrack/data/security'
import { tableOpen } from '@lifetrack/core/moduleLocks'
import { reportError } from '@/lib/errorReporting'
import { db } from '@/services/db'
import { AppError } from '@/services/errors'
import { security } from '@/services/security'
import * as outbox from './outbox'
import { clearSnapshots, flushSnapshot, readSnapshot, saveSnapshot } from './snapshots'
import { vaultReady } from './vault'
import { available } from './idb'

// Tables that are never queued: the app writes them for itself, and a replay after the fact would announce things twice or out of date.
const NEVER_QUEUE = new Set(['notifications'])
// A new row here is the lock that says who runs a routine: a claim kept on this device is not a claim, and the routine would run a second
// time. Progress on a run that was already claimed may wait like any other change, or a dropped connection would repeat finished steps.
const UPDATE_ONLY = new Set(['automation_executions'])

let uid = null
let starting = Promise.resolve() // settles once the outbox and the vault are open
let copiesAllowed = false // may the device's copy be shown before the server has answered?
let noAnswer = false // the app was opened without an answer from the server (see SecurityProvider)
let isClosed = () => false // tables of a module that is locked right now: the server answers those with nothing
let enabled = false
let engine = null
let bound = { applied: () => {}, reload: () => {} }
let cleanup = []
const listeners = new Set()
const emit = () => listeners.forEach((f) => f())

/** The store tells us how to show confirmed rows and how to refetch a table. */
export const bindStore = (fns) => {
  bound = fns
}

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false
/** One tab at a time across the browser, where the browser can arrange that (Web Locks). */
const oneTab = (run) =>
  navigator.locks?.request ? navigator.locks.request('lifetrack-sync', { ifAvailable: true }, (lock) => (lock ? run() : undefined)) : run()
/** Asked only when the server does not return a row that should be there: it answers for a locked app or module with nothing. */
async function isOpen(table) {
  try {
    return tableOpen(await security.getState(), table)
  } catch (e) {
    if (isNotInstalled(e)) return true // no locks exist in this database
    throw isSessionEnded(e) ? new AppError('Your session has expired. Please sign in again.', { code: 'jwt', cause: e }) : e
  }
}

export const start = (userId) => (starting = begin(userId))

async function begin(userId) {
  stop()
  uid = userId
  enabled = !!userId && available() && (await vaultReady())
  if (uid !== userId) return // signed out / switched while the vault was opening
  if (!enabled) return emit()
  await outbox.init(userId)
  engine = createEngine({
    db,
    queue: outbox.queue,
    // Later changes to the same rows may still be waiting: they stay on the screen.
    applied: (table, { rows, removedIds }) => bound.applied(table, { rows: outbox.overlay(table, rows, { add: false }), removedIds }),
    online,
    exclusive: oneTab,
    isOpen,
    report: (e) => reportError('sync', e),
  })
  engine.subscribe(emit)
  outbox.subscribe(emit)
  outbox.onWritten(emit)
  const run = (force) => () => void engine?.flush({ force })
  const onVisible = () => document.visibilityState === 'visible' && run(false)()
  const onOnline = () => {
    emit()
    setTimeout(run(true), 400) // let the connection settle before the first request
  }
  const onOffline = emit
  const onMessage = (e) => e.data?.type === 'lifetrack-sync' && run(true)()
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)
  navigator.serviceWorker?.addEventListener?.('message', onMessage)
  const poll = setInterval(() => outbox.all().some((o) => o.status === 'pending') && online() && run(false)(), 60_000)
  cleanup = [
    () => window.removeEventListener('online', onOnline),
    () => window.removeEventListener('offline', onOffline),
    () => document.removeEventListener('visibilitychange', onVisible),
    () => navigator.serviceWorker?.removeEventListener?.('message', onMessage),
    () => clearInterval(poll),
    () => engine?.stop(),
  ]
  emit()
  if (online()) void engine.flush({ force: true }) // changes left over from a previous visit go out first thing
}

/** Sign-out or user switch: stop sending. The unsent changes stay (encrypted) on this device and go out after the next sign-in. */
export function stop() {
  cleanup.forEach((f) => f())
  cleanup = []
  engine = null
  enabled = false
  uid = null
  outbox.detach()
  emit()
}

export const isEnabled = () => enabled

// ------------------------------------------------------------------ queueing
const mayQueue = (table, kind) => enabled && !NEVER_QUEUE.has(table) && (kind === 'update' || !UPDATE_ONLY.has(table))
/** Should a failed write be kept for later instead of reported as failed? */
export const shouldQueue = (table, error, kind) => mayQueue(table, kind) && (error ? !!error.isNetwork : !online())
/** Offline right now: skip the request instead of waiting for it to time out. */
export const knownOffline = () => enabled && !online()
export const maybeOffline = () => noAnswer || !online()
/** The same, for a first load, which can come before the device's store is open. The libraries take 7 to 25 seconds to give up on a request. */
export const skipRequest = async () => {
  await starting.catch(() => {})
  return enabled && (noAnswer || !online())
}
/** Set while the app is open without having heard from the server: the browser can think it is online on a Wi-Fi that leads nowhere. */
export const setNoAnswer = (yes) => {
  noAnswer = yes
}
/** An earlier change to the same row is still waiting (or one that makes a row this one mentions): sent now, this one would be undone or refused. */
export const mustWait = (change) => mayQueue(change.table, change.kind) && outbox.isBehind(change)
/** Changes to this table are about to be sent. */
export const isWaiting = (table) => enabled && outbox.forTable(table).some((o) => o.status === 'pending')

const kick = () => {
  if (!enabled) return
  void navigator.serviceWorker?.ready?.then((r) => r.sync?.register?.('lifetrack-sync')).catch(() => {}) // the browser wakes us when it is back online, where supported
  engine?.schedule()
}

const WRITE_LIMIT = 3000 // a browser whose database hangs must not hold up the form that is being saved
/**
 * Keep changes to a table on this device until they can be sent (see `Change` in @lifetrack/data/offlineQueue). They are in the list at once; this resolves when
 * they are on the disk, together with the table's rows: opened again without a connection, a page without a copy of its rows shows none of the waiting changes.
 */
export async function keep(table, changes) {
  const written = [flushSnapshot(uid, table), ...changes.map((c) => outbox.enqueue(c))]
  kick()
  let timer
  await Promise.race([Promise.all(written), new Promise((r) => (timer = setTimeout(r, WRITE_LIMIT)))])
  clearTimeout(timer)
}

/** The waiting changes laid over the server's rows, except in a module that is locked: the server shows nothing of it, and neither do they. */
export const overlay = (table, rows) => (isClosed(table) ? rows : outbox.overlay(table, rows))
export const hasQueued = (table, id) => outbox.hasQueued(table, id)
export const rowState = (table, id) => outbox.stateOfRow(table, id)

// ------------------------------------------------------------------ read cache
export const persist = (table, rows) => enabled && !isClosed(table) && saveSnapshot(uid, table, rows) // "nothing, because it is locked" is not a copy
export const hydrate = async (table) => {
  await starting.catch(() => {}) // opened without a connection, a request fails before the device's store is open
  return enabled ? readSnapshot(uid, table) : null
}
/**
 * Opening the app: may the device's copies be shown while the server is asked? Set by SecurityProvider from the server's first answer about locks,
 * so a copy never appears before the lock has been checked. `setClosedTables` keeps out the modules that are locked, whatever this says.
 */
export const allowCopies = (yes) => {
  copiesAllowed = yes
}
export const setClosedTables = (fn) => {
  isClosed = fn
}
export const mayShowCopy = (table) => copiesAllowed && !isClosed(table)
export const firstCopy = async (table) => {
  await starting.catch(() => {})
  const copy = mayShowCopy(table) ? await hydrate(table) : null
  return mayShowCopy(table) ? copy : null // it may have been locked while the copy was read
}
/** Locked, module locks changed, signed out: nothing may stay readable on disk, or be shown from it until the next time the app is opened. */
export const forgetCache = () => {
  allowCopies(false)
  return clearSnapshots(uid ?? undefined)
}
/** This person's data, or their account, is deleted: nothing of it stays in this browser either, neither the copies nor what was still waiting to be sent. */
export const wipeAll = async (userId) => {
  if (!userId) return // without one it would be everybody's
  await clearSnapshots(userId)
  await outbox.wipe(userId)
}

// ------------------------------------------------------------------ actions
export const syncNow = () => engine?.flush({ force: true })
export const retry = (id) => engine?.retry(id)
export const discard = (id) => engine?.discard(id, bound.reload)
export const resolve = (id, choice) => engine?.resolve(id, choice)
/** Signed in again, or unlocked: what waited for that goes now. */
export const resume = () => (outbox.all().length ? engine?.resume() : undefined)
export const entries = () => outbox.all()

// ------------------------------------------------------------------ status for the UI
let cached = null
const compute = () => {
  const e = engine?.getSnapshot()
  const o = online()
  const unwritten = outbox.unwritten()
  const key = JSON.stringify([enabled, o, e, outbox.all().length, unwritten])
  if (cached?.key === key) return cached.value
  const v = {
    enabled,
    online: o,
    running: !!e?.running && (e?.total ?? 0) > 0, // an empty round (nothing waiting) is not worth announcing
    paused: e?.paused ?? null,
    pending: e?.pending ?? 0,
    failed: e?.failed ?? 0,
    conflicts: e?.conflicts ?? 0,
    total: e?.total ?? 0,
    unwritten, // not on the disk yet: these would be lost if the page were closed now
    lastSyncAt: e?.lastSyncAt ?? null,
    nextAt: Number.isFinite(e?.nextAt) ? e.nextAt : null,
  }
  v.state = !o
    ? 'offline'
    : v.failed + v.conflicts > 0
      ? 'attention'
      : v.paused
        ? 'signin'
        : v.running
          ? 'syncing'
          : v.pending > 0
            ? 'pending'
            : 'synced'
  cached = { key, value: v }
  return v
}
const subscribe = (f) => (listeners.add(f), () => listeners.delete(f))
export const getStatus = compute
export const useSyncStatus = () => useSyncExternalStore(subscribe, compute)
/** The list of queued changes for the Sync Center. */
export const useQueue = () => useSyncExternalStore((f) => outbox.subscribe(f), outbox.all)

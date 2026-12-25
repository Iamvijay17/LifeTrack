// What the server last said about the app lock of the account on this phone, for opening the app without a connection (lockController.ts). Only one answer is
// worth keeping: "there is no app lock". A lock, no answer yet, another account's answer, signed out, or an entry that cannot be read are all the same here,
// nothing, and nothing keeps the app closed until the server can be asked. Pure: the key store is injected.

export interface LockMemory {
  /** Was the server's last word for this account on this phone that it has no app lock? False whenever that is not certain. */
  has(uid: string): Promise<boolean>
  /** The server's word for this account. It replaces whatever was kept, also what belonged to another account. */
  note(uid: string, noLock: boolean): Promise<void>
  /** Signed out, or a lock is about to be switched on here. */
  forget(): Promise<void>
}
export interface KeyStore<Options = unknown> {
  getItemAsync(key: string, options?: Options): Promise<string | null>
  setItemAsync(key: string, value: string, options?: Options): Promise<void>
  deleteItemAsync(key: string, options?: Options): Promise<void>
}

const KEY = 'lifetrack.no-app-lock'

/** `options`: how the entry is protected. It is asked for each time, because the key store's constants come from the native side. */
export function createLastAnswer<Options>(store: KeyStore<Options>, options: () => Options): LockMemory {
  let said: string | null | undefined // the last word since the app was opened: it counts also when the entry could not be changed
  let kept: string | null | undefined // what the entry holds, once that is certain: the server says the same again and again
  let turn: Promise<unknown> = Promise.resolve()
  // One after the other, so what is said last is also what stays.
  const inTurn = <T>(job: () => Promise<T>, otherwise: T): Promise<T> => {
    const run = turn.then(job).catch(() => otherwise)
    turn = run
    return run
  }
  /** A failure is not an error for anybody: the entry is written again with the next answer. */
  const keep = (uid: string | null) => {
    said = uid
    return inTurn(async () => {
      if (kept === uid) return
      kept = undefined
      if (uid) await store.setItemAsync(KEY, uid, options())
      else await store.deleteItemAsync(KEY, options()).catch(() => store.setItemAsync(KEY, '', options())) // it must not say "no lock" any longer
      kept = uid
    }, undefined)
  }

  return {
    has: (uid) => inTurn(async () => (said === undefined || said === uid) && (await store.getItemAsync(KEY, options())) === uid, false),
    note: (uid, noLock) => keep(noLock ? uid : null),
    forget: () => keep(null),
  }
}

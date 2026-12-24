import type { Cipher } from './savedCopy'

// The disk of the queue of changes that wait for a connection (@lifetrack/data/offlineQueue): one sealed file per change, in a folder per account, under a
// key of that account's own. Pure: the files and the key store are injected (waitingDevice.ts).
//
// Unlike the saved copy (savedCopy.ts), nothing here can be downloaded again. So nothing is thrown away because it could not be read, a file is replaced only
// by one that is complete, and a key store that does not answer is an error and never a reason to make a new key: that would make the waiting changes unreadable.

/** Raise it when the meaning of a file changes. */
const VERSION = 1
const PART = '.part'

/** Files by name, in a folder per account. */
export interface WaitingFiles {
  /** Empty when the folder is not there. */
  list(uid: string): Promise<string[]>
  read(uid: string, name: string): Promise<Uint8Array>
  write(uid: string, name: string, bytes: Uint8Array): Promise<void>
  /** Gives a file another name, in place of the one that has it. */
  move(uid: string, from: string, to: string): Promise<void>
  /** Fine when it is not there. */
  remove(uid: string, name: string): Promise<void>
  clear(uid: string): Promise<void>
}
export interface WaitingVault {
  /** Null when this account has no key on this phone; rejects when the key store cannot say. */
  find(uid: string): Promise<Cipher | null>
  create(uid: string): Promise<Cipher>
  destroy(uid: string): Promise<void>
}
/** What the disk needs to know of a change; the rest is written and read as it is. */
export interface WaitingEntry { id: string; user: string; [field: string]: unknown }

/** The queue does one thing after the other, so nothing here has to. */
export function createWaitingDisk({ files, vault }: { files: WaitingFiles; vault: WaitingVault }) {
  const boundTo = (uid: string, id: string) => `${VERSION}:${uid}:${id}`
  const idsOf = (names: string[]) => [...new Set(names.map((n) => (n.endsWith(PART) ? n.slice(0, -PART.length) : n)))]

  /**
   * The app can be closed at any moment of a write. A complete new version whose renaming did not happen is the change as it was last; anything less than
   * complete does not open, and the version before it is still there.
   */
  async function readOne(cipher: Cipher, uid: string, id: string, names: string[]): Promise<WaitingEntry | null> {
    for (const name of [id + PART, id]) {
      if (!names.includes(name)) continue
      try {
        return JSON.parse(await cipher.open(await files.read(uid, name), boundTo(uid, id)))
      } catch { /* not complete, damaged, or not this account's */ }
    }
    return null
  }

  return {
    /** Everything of this account that can be read. Rejects when the key store or the folder cannot be read: "nothing is waiting" would be wrong then. */
    async read(uid: string): Promise<WaitingEntry[]> {
      const names = await files.list(uid)
      if (!names.length) return []
      const cipher = await vault.find(uid)
      if (!cipher) return []
      const found = await Promise.all(idsOf(names).map((id) => readOne(cipher, uid, id, names)))
      return found.filter((e) => e !== null)
    },
    async write(entry: WaitingEntry): Promise<void> {
      const uid = entry.user
      let cipher = await vault.find(uid)
      if (!cipher) {
        await files.clear(uid) // what is left under a key that is gone can never be opened again
        cipher = await vault.create(uid)
      }
      await files.write(uid, entry.id + PART, await cipher.seal(JSON.stringify(entry), boundTo(uid, entry.id)))
      await files.move(uid, entry.id + PART, entry.id)
    },
    async erase(entry: { id: string; user: string }): Promise<void> {
      await files.remove(entry.user, entry.id + PART) // first: left behind alone, it would be read as the change
      await files.remove(entry.user, entry.id)
    },
    /** The account is gone: its key first, without which whatever is left is noise. */
    async wipe(uid?: string): Promise<void> {
      if (!uid) return
      await vault.destroy(uid)
      await files.clear(uid)
    },
    /** How many changes wait, without opening any: known on the lock screen too. */
    count: async (uid: string): Promise<number> => idsOf(await files.list(uid)).length,
  }
}
export type WaitingDisk = ReturnType<typeof createWaitingDisk>

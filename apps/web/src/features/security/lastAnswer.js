// What the server last said about the app lock of the account in this browser, for opening LifeTrack without a connection. Only one answer is worth keeping:
// "there is no app lock". A lock, no answer yet, another account's answer, signed out, or storage that cannot be used are all the same here: nothing, and
// nothing keeps the app closed until the server can be asked. The phone has the same rule (apps/mobile/src/features/security/lastAnswer.ts).
const KEY = 'lifetrack:no-app-lock'

export const lastAnswer = {
  /** Was the server's last word for this account in this browser that it has no app lock? */
  has(uid) {
    try {
      return !!uid && localStorage.getItem(KEY) === uid
    } catch {
      return false
    }
  },
  /** The server's word for this account. It replaces what was kept, also what belonged to another account. */
  note(uid, noLock) {
    try {
      if (noLock) localStorage.setItem(KEY, uid)
      else localStorage.removeItem(KEY)
    } catch {
      /* storage unavailable: nothing is kept, and the app stays closed without a connection */
    }
  },
  /** Signed out, or a lock is about to be switched on here. */
  forget: () => lastAnswer.note(null, false),
}

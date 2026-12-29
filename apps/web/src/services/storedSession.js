// The sign-in as the library keeps it in this browser, read without the library's help. After an hour a sign-in has to be renewed, and the library does that before
// it says anything: without a connection it gives up after 25 seconds, and then says that nobody is signed in. Too late and not true, for opening the app with.
// `storageKey` and `lastRefreshFailure` are not on the library's public side: tests/storedSession.test.js runs with the real library and fails when they change.
export function createStoredSession(auth, storage = () => localStorage) {
  return {
    /** The sign-in kept here, also when it has run out. Null when there is none, or it cannot be read. */
    read() {
      try {
        const s = JSON.parse(storage().getItem(auth.storageKey) ?? 'null')
        return s?.access_token && s.refresh_token && typeof s.user?.id === 'string' ? s : null
      } catch {
        return null
      }
    },
    /** For signing out without a connection: the library would try to renew it first. */
    remove() {
      try {
        storage().removeItem(auth.storageKey)
      } catch {
        /* the library signs out by itself, only later */
      }
    },
    /** After a renewal that failed, the library does not try again for a minute, and every request fails meanwhile. This ends that. */
    renewAgain() {
      auth.lastRefreshFailure = null
    },
  }
}

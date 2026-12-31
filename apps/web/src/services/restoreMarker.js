// A restore that was begun and not finished (the page was closed, the connection was lost), remembered on this device so that the person is told. Small on
// purpose: the app looks for it at every start.
import { getUserId } from './session'

const key = () => `lifetrack:restore:${getUserId()}`

export const markRestore = (mark) => {
  try {
    if (mark) localStorage.setItem(key(), JSON.stringify(mark))
    else localStorage.removeItem(key())
  } catch {
    /* no storage: only the reminder is lost */
  }
}
/** { name, done, total } or null. */
export const unfinishedRestore = () => {
  try {
    return JSON.parse(localStorage.getItem(key()))
  } catch {
    return null
  }
}

// One dialog at a time. Anything that wants to open a modal (the missing-information form, the release notes, the setup checklist, the guided setup)
// asks this coordinator first; only one holds the slot, and the others wait their turn instead of stacking. Pure: it holds no timers and no screen.
//
//   request(id, { priority, passive })
//     passive     true for things nobody asked for (release notes): they never take the slot from, or jump ahead of, a dialog the person opened.
//     priority    higher goes first when several are waiting.
//   A dialog the person opened (passive: false) takes the slot over from a passive one, which goes back to waiting; its holder is told (`evicted`).
//   release(id) frees the slot (or drops a waiting request); the best waiting request is granted next.

export function createOverlayCoordinator() {
  let active = null // { id, priority, passive }
  let waiting = [] // requests not yet granted, best first
  let seq = 0
  const listeners = new Set()
  const emit = () => listeners.forEach((f) => f())
  const order = (a, b) => (a.passive === b.passive ? 0 : a.passive ? 1 : -1) || b.priority - a.priority || a.seq - b.seq

  const grantNext = () => {
    if (active || !waiting.length) return
    active = waiting.shift()
  }

  return {
    /** Ask for the slot. Returns true when it is yours now; if not, you are queued and `current()` will become your id later. */
    request(id, { priority = 0, passive = false } = {}) {
      if (active?.id === id) return true
      waiting = waiting.filter((r) => r.id !== id)
      const req = { id, priority, passive, seq: seq++ }
      if (!active) active = req
      else if (active.passive && !passive) {
        waiting.push(active)
        active = req
      } else waiting.push(req)
      waiting.sort(order)
      emit()
      return active.id === id
    },
    release(id) {
      const before = `${active?.id}|${waiting.map((r) => r.id)}`
      if (active?.id === id) {
        active = null
        grantNext()
      } else waiting = waiting.filter((r) => r.id !== id)
      if (before !== `${active?.id}|${waiting.map((r) => r.id)}`) emit()
    },
    current: () => active?.id ?? null,
    isWaiting: (id) => waiting.some((r) => r.id === id),
    /** Everything in line, in the order it will be granted. */
    queue: () => waiting.map((r) => r.id),
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

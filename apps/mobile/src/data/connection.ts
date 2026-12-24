// Whether the server can be reached, learned from the requests themselves. The app has no module that watches the network, and one would know less: a phone
// can be on a Wi-Fi that leads nowhere.

type Fetch = (input: any, init?: any) => Promise<any>

export function createConnection() {
  let down = false
  const listeners = new Set<() => void>()
  const set = (is: boolean) => {
    if (is === down) return
    down = is
    listeners.forEach((l) => l())
  }
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
  return {
    isDown: () => down,
    /** A request got no answer. */
    lost: () => set(true),
    /** The server answered, whatever it said. */
    reached: () => set(false),
    subscribe,
    /**
     * The fetch every request to the server goes through. The library tries a failed download three more times before it says so (7 seconds), and a change made
     * meanwhile should not have to wait for that. A request that was cut off here says nothing about the connection.
     */
    watched: (send: Fetch): Fetch => async (input, init) => {
      try {
        const answer = await send(input, init)
        set(false)
        return answer
      } catch (e) {
        if (!init?.signal?.aborted) set(true)
        throw e
      }
    },
    /** Waits for `work`, but no longer than until it turns out that the server cannot be reached, or `ms` have passed: then the answer is undefined. */
    async whileUp<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
      let stop = () => {}
      const enough = new Promise<undefined>((resolve) => {
        const timer = setTimeout(() => resolve(undefined), ms)
        const off = subscribe(() => resolve(undefined)) // if it is there now, the next news is that it has gone
        if (down) resolve(undefined)
        stop = () => { clearTimeout(timer); off() }
      })
      try { return await Promise.race([enough, work]) } finally { stop() }
    },
  }
}
export type Connection = ReturnType<typeof createConnection>

/** This phone's way to the server. */
export const connection = createConnection()

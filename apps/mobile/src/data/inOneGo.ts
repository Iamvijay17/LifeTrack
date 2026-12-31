/**
 * For the query cache: what several tables have to say at the same time reaches the screens together. By itself every answer of the server is a step of its own,
 * and opening Home asks for 25 tables: the whole page was drawn again up to 25 times in a row, and the phone took no taps meanwhile.
 */
export function inOneGo(): (tell: () => void) => void {
  let waiting: (() => void)[] = []
  return (tell) => {
    if (waiting.push(tell) > 1) return
    setTimeout(() => {
      const all = waiting
      waiting = []
      for (const one of all) {
        try { one() } catch (e) { setTimeout(() => { throw e }) } // the others are told all the same
      }
    })
  }
}

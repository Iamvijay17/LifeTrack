// The sample data of the web's demo mode, put into the account, so that every page of the phone app has something to show.
import { registerHooks } from 'node:module'

// The generator belongs to apps/web and uses its short names for files.
registerHooks({
  resolve: (name, context, next) => next(name === '@/lib/dates' ? new URL('../../../packages/utils/src/dates.ts', import.meta.url).href : name, context),
})

export async function addSample(account, today) {
  const { demoStages } = await import('../../web/src/lib/demoData.js')
  const made = {}
  let count = 0
  for (const { table, rows } of demoStages(today)) {
    const list = typeof rows === 'function' ? rows(made) : rows
    // One request takes rows with the same columns only, and the next stages need the rows in their order.
    const same = (a, b) => Object.keys(a).sort().join() === Object.keys(b).sort().join()
    for (let i = 0; i < list.length; ) {
      let end = i + 1
      while (end < list.length && same(list[i], list[end])) end++
      ;(made[table] ??= []).push(...(await account.add(table, list.slice(i, end))))
      i = end
    }
    count += list.length
  }
  return count
}

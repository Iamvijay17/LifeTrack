// GENERATED from packages/utils/src/rows.ts by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Putting rows in order and in groups.

/**
 * Which of two texts comes first, letter by letter, for sort(). For dates, times and timestamps, which are written so that the order of the text is the order in
 * time, and for ids. Not `localeCompare`: on the phone that builds a new comparer for a person's language, in Java, for every single pair (thousands of times
 * to sort one list). Names and titles do need the language: compareNames.
 */
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

let alphabet: Intl.Collator | undefined
/** Which of two names comes first in the alphabet, as a person reads it. The same order as `localeCompare`, with one comparer for all of them. */
export const compareNames = (a: string, b: string): number => (alphabet ??= new Intl.Collator()).compare(a, b)

/** The rows in groups: Map of `keyOf(row)` -> its rows, in the order they came. A row without a key is left out. */
export function groupBy<T, K>(rows: readonly T[], keyOf: (row: T) => K | null | undefined): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const row of rows) {
    const key = keyOf(row)
    if (key == null) continue
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

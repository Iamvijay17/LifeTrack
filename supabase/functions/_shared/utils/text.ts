// GENERATED from packages/utils/src/text.ts by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
/** "React, #Interview, react" → ['react','interview'] (lower-case, unique, max 12). */
export const parseTags = (s: unknown): string[] =>
  [...new Set(String(s ?? '').split(',').map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))].slice(0, 12)

/** Whole-number percentage of n out of d (0 when d is 0). */
export const pct = (n: number, d: number): number => (d ? Math.round((n / d) * 100) : 0)
/** A word from the database the way a screen writes it: "in_progress" → "In progress", "high" → "High". */
export const asLabel = (word: string | null | undefined): string => {
  const said = String(word ?? '').replaceAll('_', ' ')
  return said.charAt(0).toUpperCase() + said.slice(1)
}
/** "1 session" / "3 sessions". */
export const plural = (n: number, s: string, p: string = s + 's'): string => `${n} ${n === 1 ? s : p}`

/** A whole number in Indian groups, "12,34,567": what Intl writes for it, without the call to the phone's system (a year of days needs thousands of them). */
function groupWhole(n: number): string {
  const digits = String(Math.abs(n))
  let out = digits.slice(-3)
  for (let rest = digits.slice(0, -3); rest; rest = rest.slice(0, -2)) out = `${rest.slice(-2)},${out}`
  return n < 0 ? `-${out}` : out
}

const numberFormatters = new Map<string, Intl.NumberFormat>()
/** `n.toLocaleString(locale, options)`, with one formatter for each way of writing a number. toLocaleString makes a new one every time, and that is slow on the phone. */
export function formatNumber(n: number, options?: Intl.NumberFormatOptions, locale = 'en-IN'): string {
  if (!options && locale === 'en-IN' && Number.isSafeInteger(n)) return groupWhole(n)
  const key = locale + JSON.stringify(options ?? {})
  let f = numberFormatters.get(key)
  if (!f) numberFormatters.set(key, (f = new Intl.NumberFormat(locale, options)))
  return f.format(n)
}

/** Millilitres the way every screen writes them: "2,400 ml". Nothing recorded is "0 ml". */
export const fmtMl = (ml: number | null | undefined): string => `${formatNumber(Math.round(Number(ml) || 0))} ml`

// ---- Count-up numbers: shared by the web and native animated values, so both count the same way and land on exactly the same text.
export type CountPart = string | { value: number; decimals: number; grouped: boolean; fixed: boolean; raw: string }

/** Splits "₹12,345" or "2h 30m" into its text and its numbers. The second number of "3/5" is a total, so it is marked to stand still. */
export function parseCountable(text: string): CountPart[] {
  const parts: CountPart[] = []
  let last = 0
  for (const match of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = match[0]
    const at = match.index ?? 0
    parts.push(text.slice(last, at))
    parts.push({ value: Number(raw.replaceAll(',', '')), decimals: raw.split('.')[1]?.length ?? 0, grouped: raw.includes(','), fixed: text[at - 1] === '/', raw })
    last = at + raw.length
  }
  parts.push(text.slice(last))
  return parts
}

/** The text at progress `t` (0-1) of counting from `from` (the previous value's parts, or zero) to `parts`. */
export function drawCountable(parts: CountPart[], from: CountPart[] | null, t: number): string {
  const starts = from?.filter((x) => typeof x === 'object') as { value: number }[] | undefined
  let n = -1
  return parts
    .map((part) => {
      if (typeof part === 'string') return part
      n++
      if (part.fixed) return part.raw
      const start = starts?.[n]?.value ?? 0
      const value = start + (part.value - start) * t
      return formatNumber(value, { minimumFractionDigits: part.decimals, maximumFractionDigits: part.decimals, useGrouping: part.grouped }, part.grouped ? 'en-IN' : 'en-US')
    })
    .join('')
}
export const hasCountable = (parts: CountPart[]) => parts.some((x) => typeof x === 'object')

// GENERATED from packages/utils/src/money.ts by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Money is always an integer number of paise (1 INR = 100 paise). Never use floats for storage.
export const CURRENCIES: Record<string, { locale: string; symbol: string }> = { INR: { locale: 'en-IN', symbol: '₹' }, USD: { locale: 'en-US', symbol: '$' }, EUR: { locale: 'de-DE', symbol: '€' } }

/**
 * Parse a user-typed amount ("1,250.5") to integer paise using string math only. Returns null if invalid. Commas group thousands or lakhs, so three
 * digits follow the last one; a single comma before the last one or two digits is a decimal comma ("12,50" is 12.50, never 1,250).
 */
export function parseMoney(input: unknown): number | null {
  if (input == null) return null
  const s = String(input).replace(/[\s₹$€]/g, '').replace(/^(\d+),(\d{0,2})$/, '$1.$2')
  if (!/^(\d[\d,]*,\d{3}|\d+)(\.\d{0,2})?$/.test(s)) return null
  const [whole, frac = ''] = s.replace(/,/g, '').split('.')
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
  return Number.isSafeInteger(paise) ? paise : null
}

export function paiseToInput(paise: number | null | undefined): string {
  if (paise == null) return ''
  const w = Math.trunc(paise / 100)
  const f = String(paise % 100).padStart(2, '0')
  return f === '00' ? String(w) : `${w}.${f}`
}

const moneyFormatters = new Map<string, Intl.NumberFormat>() // making one costs far more than using it, and a list formats hundreds of amounts
export function formatMoney(paise: number | null | undefined, currency = 'INR', { compact = false }: { compact?: boolean } = {}): string {
  const code = CURRENCIES[currency] ? currency : 'INR' // unknown codes fall back to INR consistently (locale, symbol and currency)
  const cfg = CURRENCIES[code]
  const value = (paise ?? 0) / 100
  const hasFraction = !compact && Math.abs(paise ?? 0) % 100 !== 0
  const key = `${code}|${compact}|${hasFraction}`
  let f = moneyFormatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat(cfg.locale, {
      style: 'currency', currency: code, notation: compact ? 'compact' : 'standard',
      minimumFractionDigits: hasFraction ? 2 : 0, maximumFractionDigits: compact ? 1 : 2,
    })
    moneyFormatters.set(key, f)
  }
  return f.format(value)
}

/** Annual package helpers: users enter lakhs per annum (LPA); stored as paise per year. A lakh goes five digits further than a rupee: 12.34567 is ₹12,34,567. */
export const lpaToPaise = (lpa: unknown): number | null => {
  const [, lakhs = lpa, finer = ''] = /^(.*\.\d\d)(\d{1,5})$/.exec(String(lpa ?? '').trim()) ?? []
  const p = parseMoney(lakhs)
  const paise = p == null ? NaN : p * 100000 + Number(finer.padEnd(5, '0'))
  return Number.isSafeInteger(paise) ? paise : null
}
/** Divided once, so that what a form shows for it is read back to the same paisa. */
export const paiseToLpa = (paise: number | null | undefined): number | null => (paise == null ? null : paise / 10_000_000)

/** '12 LPA' for a stored package (paise per year), or null when there is none. */
export const formatLpa = (paise: number | null | undefined): string | null => (paise == null ? null : `${paiseToLpa(paise)} LPA`)

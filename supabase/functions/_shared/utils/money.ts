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

// The steps of a short amount, as the currency's readers write them, smallest first.
const STEPS: Record<string, [size: number, name: string][]> = {
  INR: [[1e3, 'K'], [1e5, 'L'], [1e7, 'Cr'], [1e10, 'KCr'], [1e12, 'LCr']],
  USD: [[1e3, 'K'], [1e6, 'M'], [1e9, 'B'], [1e12, 'T']],
  EUR: [[1e6, '\u00a0Mio.'], [1e9, '\u00a0Mrd.'], [1e12, '\u00a0Bio.']],
}
/** Written here, not by Intl: the phone's JavaScript engine takes no notice of `notation: 'compact'` and said "₹17,600.8" where the web said "₹17.6K". */
function shortMoney(paise: number, code: string): string {
  const steps = STEPS[code]
  const all = Math.abs(paise)
  let at = steps.filter(([size]) => all >= size * 100).length - 1
  if (at < 0) return formatMoney(all < 100_000 ? paise : Math.round(paise / 100) * 100, code)
  let tenths = Math.round(all / (steps[at][0] * 10))
  if (at + 1 < steps.length && tenths * steps[at][0] >= steps[at + 1][0] * 10) { at += 1; tenths = 10 } // 99,999 is "1L", not "100K"
  const number = (tenths / 10).toFixed(tenths % 10 ? 1 : 0)
  const said = code === 'EUR' ? `${number.replace('.', ',')}${steps[at][1]}\u00a0€` : `${CURRENCIES[code].symbol}${number}${steps[at][1]}`
  return paise < 0 ? `-${said}` : said
}

const moneyFormatters = new Map<string, Intl.NumberFormat>() // making one costs far more than using it, and a list formats hundreds of amounts
export function formatMoney(paise: number | null | undefined, currency = 'INR', { compact = false }: { compact?: boolean } = {}): string {
  const code = CURRENCIES[currency] ? currency : 'INR' // unknown codes fall back to INR consistently (locale, symbol and currency)
  if (compact) return shortMoney(paise ?? 0, code)
  const cfg = CURRENCIES[code]
  const value = (paise ?? 0) / 100
  const hasFraction = Math.abs(paise ?? 0) % 100 !== 0
  const key = `${code}|${hasFraction}`
  let f = moneyFormatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat(cfg.locale, { style: 'currency', currency: code, minimumFractionDigits: hasFraction ? 2 : 0, maximumFractionDigits: 2 })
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

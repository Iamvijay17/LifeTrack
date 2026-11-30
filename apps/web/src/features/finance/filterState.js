// What the filter bar holds (amounts as the text being typed) and the query it stands for.
import { NO_FILTERS } from '@/domain/finance'
import { parseMoney } from '@/lib/money'

export const EMPTY_FILTERS = Object.freeze({ types: [], categories: [], methods: [], recurring: '', q: '', minText: '', maxText: '' })

/** An amount that cannot be read narrows nothing; the field says so. */
export const toQuery = ({ minText, maxText, ...f }) => ({
  ...NO_FILTERS,
  ...f,
  min: minText.trim() ? parseMoney(minText) : null,
  max: maxText.trim() ? parseMoney(maxText) : null,
})

export function amountError({ minText, maxText }) {
  const bad = [minText, maxText].some((t) => t.trim() && parseMoney(t) === null)
  if (bad) return 'Enter amounts as numbers, e.g. 250 or 99.50.'
  const min = parseMoney(minText)
  const max = parseMoney(maxText)
  return minText.trim() && maxText.trim() && min > max ? 'The minimum is higher than the maximum.' : null
}

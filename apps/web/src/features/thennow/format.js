import { TREND_WORD, VERDICT_WORD, changeText, formatThenNowValue } from '@lifetrack/core/thenNow'
import { fmtDay } from '@/lib/dates'

export { TREND_WORD, VERDICT_WORD }
export const formatValue = formatThenNowValue

/** What the change reads as: "+12%", "+5 pts", "New: 3" (never a percentage against zero), "No change", "Not available". */
export const changeOf = changeText

export const rangeText = (from, to) =>
  from === to ? fmtDay(from, 'EEE d MMM yyyy') : `${fmtDay(from, 'd MMM yyyy')} – ${fmtDay(to, 'd MMM yyyy')}`

/** The two periods in words for the banner and for exports: exact dates, and how many days are counted. */
export function describePeriods(result) {
  const { current, previous } = result.ranges
  const { partial, future, names } = result
  const cur = future ? `${rangeText(current.from, current.to)} (not started)` : rangeText(current.from, current.upto)
  const prev = previous.days ? rangeText(previous.from, previous.upto) : 'No earlier period'
  return {
    names,
    cur,
    prev,
    curDays: current.days,
    prevDays: previous.days,
    note: future
      ? 'This period has not started yet, so nothing is compared.'
      : partial
        ? `${names[0]} is still running: it is compared with the same ${current.days} ${current.days === 1 ? 'day' : 'days'} of the period before (the full period ends ${fmtDay(current.to, 'd MMM yyyy')}).`
        : '',
  }
}

export const UNIT_NAME = {
  minutes: 'minutes',
  rate: '%',
  money: 'currency',
  kg: 'kg',
  count: 'count',
  ml: 'ml',
  steps: 'steps',
  score: 'score / 5',
}

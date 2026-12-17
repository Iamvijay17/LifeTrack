// Argument shapes shared by the tools. Every tool argument is validated with these before any code of ours sees it.
import { z } from 'zod'
import { isValidDay, parseMoney } from '@lifetrack/utils'

export const day = z.string().refine(isValidDay, 'Use a real date as YYYY-MM-DD')
export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month as YYYY-MM')
export const id = z.uuid('Use an id returned by a LifeTrack tool')
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM')
export const text = (max: number) => z.string().trim().max(max)
/** A money amount in major units (rupees, dollars). Kept as typed text so no float arithmetic touches it. */
export const amount = z
  .union([z.number(), z.string().trim().max(20)])
  .transform((v) => String(v))
  .refine((v) => {
    const paise = parseMoney(v)
    return paise !== null && paise > 0
  }, 'Use an amount greater than 0 with at most 2 decimals')
export const confirmation = z.string().max(200).optional().describe('Only send the token returned by the preview, after the person has agreed to it.')

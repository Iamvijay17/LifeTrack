// What every tool works with, and the small helpers they share.
import type { z } from 'zod'
import type { Row, TableName } from '@lifetrack/types'
import { addDays, parseMoney, todayStr } from '@lifetrack/utils'
import type { Principal } from '../auth/authorization'
import { canRead } from '../auth/authorization'
import type { LockModule, Settings, UserData } from '../services/data'
import { ToolError } from '../middleware/error-handler'
import type { Confirmations } from '../services/confirmation'

export interface ToolContext {
  principal: Principal
  data: UserData
  settings: Settings
  tz: string
  today: string
  now: number
  weekStartsOn: number
  confirmations: Confirmations
  /** Set by a tool that only previewed a change, so the activity log says so. */
  note: { preview?: boolean }
}

export interface ToolDef<I extends z.ZodObject = z.ZodObject> {
  name: string
  input: I
  /** Modules this tool is about: if one is locked, the call is refused instead of answering with nothing. */
  lock?: LockModule[]
  run: (args: z.output<I>, ctx: ToolContext) => Promise<Record<string, unknown>>
}
export const defineTool = <I extends z.ZodObject>(tool: ToolDef<I>): ToolDef => tool as unknown as ToolDef

export async function createContext(principal: Principal, data: UserData, confirmations: Confirmations, now = Date.now()): Promise<ToolContext> {
  const settings = await data.settings()
  const tz = String(settings.timezone)
  return {
    principal, data, settings, tz, today: todayStr(tz, new Date(now)), now, weekStartsOn: Number(settings.week_starts_on ?? 1), confirmations, note: {},
  }
}

/** A table's rows when the connection may read that module; otherwise nothing. Used by overviews that span modules. */
export const visible = <T extends TableName>(ctx: ToolContext, module: string, table: T): Promise<Row<T>[]> =>
  canRead(ctx.principal, module) ? ctx.data.rows(table) : Promise.resolve([])
export const sees = (ctx: ToolContext, module: string) => canRead(ctx.principal, module)

/** Integer paise to a number in major units. */
export const money = (paise: number | null | undefined) => (paise == null ? null : Math.round(paise) / 100)
export const toPaise = (value: string) => parseMoney(value) as number

export function period(ctx: ToolContext, args: { from?: string; to?: string }, defaultDays: number) {
  const to = args.to ?? ctx.today
  const from = args.from ?? addDays(to, -(defaultDays - 1))
  if (from > to) throw new ToolError('"from" must not be after "to".')
  return { from, to }
}

export const round = (n: number | null | undefined, places = 1) => (n == null ? null : Math.round(n * 10 ** places) / 10 ** places)

/** Find the one row a person meant by id or (case-insensitive) name, or say what there is to choose from. */
export function pick<R extends { id: string }>(rows: R[], ref: string, label: (r: R) => string, what: string): R {
  const wanted = ref.trim().toLowerCase()
  const exact = rows.filter((r) => r.id === ref || label(r).toLowerCase() === wanted)
  if (exact.length === 1) return exact[0]
  const near = exact.length ? exact : rows.filter((r) => label(r).toLowerCase().includes(wanted))
  if (near.length === 1) return near[0]
  const choices = (near.length ? near : rows).slice(0, 30).map((r) => `${label(r)} (id ${r.id})`)
  throw new ToolError(
    near.length ? `More than one ${what} matches "${ref}". Use the id: ${choices.join('; ')}` : `No ${what} matches "${ref}". ${choices.length ? `Available: ${choices.join('; ')}` : `There is no ${what} yet.`}`,
    'not_found',
  )
}

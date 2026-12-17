// The one path every tool call and resource read goes through: permission, locks, time limit, safe errors and the activity log.
import type { McpServer } from '@modelcontextprotocol/server'
import { MCP_TOOLS } from '@lifetrack/core/mcpCatalog'
import { canUse, catalogEntry, type Principal } from '../auth/authorization'
import { ToolError, toSafeError } from '../middleware/error-handler'
import { LOCKS, type UserData } from '../services/data'
import type { ActivityEntry } from '../auth/store'
import type { Confirmations } from '../services/confirmation'
import type { Logger } from '../utils/logger'
import { createContext, type ToolDef } from './shared'
import { analyticsTools } from './analytics.tools'
import { careerTools } from './career.tools'
import { dashboardTools } from './dashboard.tools'
import { financeTools } from './finance.tools'
import { goalTools } from './goals.tools'
import { habitTools } from './habits.tools'
import { sleepTools } from './sleep.tools'

export const TOOLS: ToolDef[] = [...dashboardTools, ...careerTools, ...financeTools, ...sleepTools, ...habitTools, ...goalTools, ...analyticsTools]
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

// The shared catalog (used by the web app's permission screens) and the implementations must list the same tools.
for (const t of MCP_TOOLS) if (!BY_NAME.has(t.name)) throw new Error(`MCP tool ${t.name} is in the catalog but not implemented`)
for (const t of TOOLS) catalogEntry(t.name)

export interface RequestScope {
  principal: Principal
  requestId: string
  data: () => Promise<UserData>
  log: (entry: Omit<ActivityEntry, 'userId' | 'connectionId' | 'clientName' | 'requestId'>) => Promise<void>
  confirmations: Confirmations
  timeoutMs: number
  logger: Logger
}

const DENIED = (name: string) =>
  `This connection is not allowed to use ${name}. The person can allow it in LifeTrack: Settings → Integrations → MCP Server.`

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

export type Outcome = { ok: true; value: Record<string, unknown> } | { ok: false; code: string; message: string }

/** Run one tool for this request's person. Never throws: a failure is an outcome with a message that is safe to show. */
export async function execute(scope: RequestScope, name: string, args: unknown, kind: 'tool' | 'resource' = 'tool'): Promise<Outcome> {
  const entry = catalogEntry(name)
  const tool = BY_NAME.get(name)!
  const started = performance.now()
  let status: ActivityEntry['status'] = 'ok'
  let errorCode: string | null = null
  let detail = ''
  let outcome: Outcome
  try {
    if (!canUse(scope.principal, name)) throw new ToolError(DENIED(name), 'permission_denied', 'denied')
    const value = await withTimeout(
      (async () => {
        const data = await scope.data()
        for (const module of tool.lock ?? []) {
          if (await data.isLocked(module)) {
            throw new ToolError(
              `${LOCKS[module].label} is locked in LifeTrack (app lock), so an AI client cannot read or change it.`,
              'module_locked',
              'denied',
            )
          }
        }
        const context = await createContext(scope.principal, data, scope.confirmations)
        const result = await tool.run(args as never, context)
        if (context.note.preview) status = 'preview'
        if (data.lockedSeen.size) {
          result.locked_modules = [...data.lockedSeen]
          result.locked_note = 'These modules are locked in LifeTrack, so their records are missing from this answer. That does not mean they are empty.'
        }
        return result
      })(),
      scope.timeoutMs,
    )
    outcome = { ok: true, value }
  } catch (error) {
    const safe = toSafeError(error)
    status = safe.status
    errorCode = safe.code
    // The log keeps our own short reason, never the arguments or a database message.
    detail = safe.code === 'permission_denied' ? 'Not allowed for this connection' : safe.code === 'module_locked' ? 'Module is locked' : safe.message.slice(0, 200)
    if (!(error instanceof ToolError)) scope.logger.error('tool failed', { tool: name, requestId: scope.requestId, error })
    outcome = { ok: false, code: safe.code, message: safe.message }
  }
  // What a person typed can be echoed in our validation messages, so those are not stored.
  if (errorCode && !['permission_denied', 'module_locked'].includes(errorCode)) detail = ''
  await scope
    .log({ name, kind, operation: entry.access as ActivityEntry['operation'], status, errorCode, detail, durationMs: performance.now() - started })
    .catch((error) => scope.logger.warn('activity was not logged', { tool: name, requestId: scope.requestId, error }))
  return outcome
}

export function registerTools(server: McpServer, scope: RequestScope) {
  for (const entry of MCP_TOOLS) {
    const tool = BY_NAME.get(entry.name)!
    const write = entry.access === 'write'
    server.registerTool(
      entry.name,
      {
        title: entry.title,
        description: entry.description,
        inputSchema: tool.input.strict(),
        annotations: {
          title: entry.title,
          readOnlyHint: !write,
          destructiveHint: write && /^(update_|log_|add_sleep)/.test(entry.name),
          openWorldHint: false,
        },
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: [write ? 'lifetrack.write' : 'lifetrack.read'] }] },
      },
      async (args: unknown) => {
        const out = await execute(scope, entry.name, args)
        if (!out.ok) return { isError: true, content: [{ type: 'text' as const, text: out.message }] }
        return { content: [{ type: 'text' as const, text: JSON.stringify(out.value) }], structuredContent: out.value }
      },
    )
  }
}

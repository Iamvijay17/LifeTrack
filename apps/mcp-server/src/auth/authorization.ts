// Who is calling and what they may do. The identity and the tool list come only from the validated token, never from tool arguments.
import { mcpCanRead, mcpScopeFor, mcpTool } from '@lifetrack/core/mcpCatalog'

export interface Principal {
  userId: string
  connectionId: string
  clientId: string | null
  clientName: string
  tools: string[]
  expiresAt: number
}

export const canUse = (p: Principal, tool: string) => p.tools.includes(tool)
export const canRead = (p: Principal, module: string): boolean => mcpCanRead(p.tools, module)
export const scopesOf = (p: Principal): string[] => mcpScopeFor(p.tools).split(' ').filter(Boolean)
export const catalogEntry = (name: string) => {
  const entry = mcpTool(name)
  if (!entry) throw new Error(`Tool ${name} is missing from the shared catalog (packages/core/src/mcpCatalog.js)`)
  return entry
}

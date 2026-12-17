// Read-only views a client can attach to a conversation. Each is one tool's answer with its default arguments, so it needs that tool's permission and
// cannot show more than the tool would.
import type { McpServer } from '@modelcontextprotocol/server'
import { execute, type RequestScope } from '../tools/registry'

export const RESOURCES = [
  { name: 'dashboard_today', uri: 'lifetrack://dashboard/today', title: 'Today', description: 'Today’s agenda across modules.', tool: 'get_today_overview', args: {} },
  { name: 'career_progress', uri: 'lifetrack://career/progress', title: 'Career progress', description: 'Job search and study progress.', tool: 'get_career_progress', args: {} },
  { name: 'finance_monthly', uri: 'lifetrack://finance/monthly', title: 'This month’s finances', description: 'Income, spending, savings and budget for this month.', tool: 'get_finance_summary', args: {} },
  { name: 'habits_today', uri: 'lifetrack://habits/today', title: 'Today’s habits', description: 'Habits and their status today.', tool: 'get_habits', args: {} },
  { name: 'sleep_summary', uri: 'lifetrack://sleep/summary', title: 'Sleep summary', description: 'Sleep over the last 7 days. Not medical advice.', tool: 'get_sleep_summary', args: {} },
  { name: 'goals_active', uri: 'lifetrack://goals/active', title: 'Active goals', description: 'Active goals and their progress.', tool: 'get_goals', args: {} },
] as const

export function registerResources(server: McpServer, scope: RequestScope) {
  for (const r of RESOURCES) {
    server.registerResource(r.name, r.uri, { title: r.title, description: r.description, mimeType: 'application/json' }, async (uri: URL) => {
      const out = await execute(scope, r.tool, r.args, 'resource')
      // A resource has no error result of its own, so a refusal is a protocol error carrying the same safe message.
      if (!out.ok) throw new Error(out.message)
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(out.value) }] }
    })
  }
}

import { useConfirm } from '@/components/shared/Confirm'
import { SettingsSection } from '@/components/shared/SettingsSection'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/form'
import { Badge } from '@/components/ui/misc'
import { CopyButton, ago, stamp } from '@/features/developers/shared'
import { useAction } from '@/hooks/useAction'
import { connectionState, endpointOf, serverState, setMcpEnabled } from '@/services/mcp'

const SERVER = {
  online: { tone: 'success', label: 'Running', text: 'Checked in within the last few minutes.' },
  offline: {
    tone: 'warning',
    label: 'Not responding',
    text: 'It has not checked in recently, so connected apps may not be able to reach you.',
  },
  never: {
    tone: 'neutral',
    label: 'Not detected',
    text: 'No MCP server has checked in yet. It has to be deployed and configured first (docs/MCP.md).',
  },
}

export function McpSwitch({ enabled, reload }) {
  const confirm = useConfirm()
  const [toggle, pending] = useAction(async (on) => {
    if (
      !on &&
      !(await confirm({
        title: 'Turn off MCP access?',
        description: 'Every connected app and token stops working until you turn it on again.',
        confirmLabel: 'Turn off',
      }))
    )
      return
    await setMcpEnabled(on)
    await reload()
  })
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium">Allow AI apps to connect to my account</p>
        <p className="text-xs text-muted-foreground">
          {enabled ? 'On. Only apps you approve can get in.' : 'Off. No app can read or change anything.'}
        </p>
      </div>
      <Switch checked={enabled} label="Allow AI apps to connect to my account" onChange={(on) => !pending && toggle(on)} />
    </div>
  )
}

function Fact({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  )
}

export function OverviewTab({ data, reload, goTo }) {
  const { enabled, status, connections, lastConnection, lastActivity } = data
  const server = SERVER[serverState(status)]
  const endpoint = endpointOf(status)
  const active = connections.filter((c) => connectionState(c) === 'active').length
  return (
    <div className="space-y-4">
      <SettingsSection headingAs="h2" title="Access">
        <McpSwitch enabled={enabled} reload={reload} />
      </SettingsSection>
      <SettingsSection headingAs="h2" title="Server">
        <div className="flex flex-wrap items-center gap-2" data-testid="server-state">
          <Badge tone={server.tone}>{server.label}</Badge>
          <span className="text-xs text-muted-foreground">{server.text}</span>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-xs text-muted-foreground">Server endpoint</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              {endpoint ? (
                <>
                  <code className="min-w-0 break-all rounded-md border border-border bg-muted/40 px-2 py-1 font-mono text-xs">
                    {endpoint}
                  </code>
                  <CopyButton text={endpoint} label="Copy URL" />
                </>
              ) : (
                <span className="text-sm">Shown once the server has checked in.</span>
              )}
            </dd>
          </div>
          <Fact label="Transport">{status ? 'Streamable HTTP' : '—'}</Fact>
          <Fact label="Server version">{status?.version || '—'}</Fact>
          <Fact label="Last heartbeat">{status ? stamp(status.last_seen_at) : '—'}</Fact>
          <Fact label="Authorised connections">{active}</Fact>
          <Fact label="Last successful connection">
            {lastConnection ? `${lastConnection.name}, ${ago(lastConnection.last_used_at)}` : 'None yet'}
          </Fact>
          <Fact label="Last activity">
            {lastActivity ? `${lastActivity.name} by ${lastActivity.client_name || 'an app'}, ${ago(lastActivity.created_at)}` : 'None yet'}
          </Fact>
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={reload}>
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => goTo('guide')}>
            How to connect
          </Button>
        </div>
      </SettingsSection>
      <p role="note" className="rounded-lg border border-border bg-surface-2/60 p-3 text-[13px] text-muted-foreground">
        What a connected app reads is sent to that app’s provider and handled under their terms, not LifeTrack’s. Give each app only what it
        needs.
      </p>
    </div>
  )
}

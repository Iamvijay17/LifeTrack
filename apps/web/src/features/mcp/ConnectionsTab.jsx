import { useState } from 'react'
import { KeyRound, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { MCP_DEFAULT_TOOLS, MCP_TOOLS } from '@lifetrack/core/mcpCatalog'
import { useConfirm } from '@/components/shared/Confirm'
import { FormDialog } from '@/components/shared/FormDialog'
import { SettingsSection } from '@/components/shared/SettingsSection'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { Badge } from '@/components/ui/misc'
import { SecretDialog, ago, stamp } from '@/features/developers/shared'
import { useAction } from '@/hooks/useAction'
import { connectionState, createMcpToken, revokeAllConnections, revokeConnection, rotateMcpToken } from '@/services/mcp'
import { McpSwitch } from './OverviewTab'
import { LockNote, ToolPicker } from './ToolPicker'

const STATE = {
  active: { tone: 'success', label: 'Authorised' },
  pending: { tone: 'warning', label: 'Waiting for the app to finish' },
  expired: { tone: 'warning', label: 'Expired' },
}
const WRITE = new Set(MCP_TOOLS.filter((t) => t.access === 'write').map((t) => t.name))
const summary = (tools) => {
  const writes = tools.filter((t) => WRITE.has(t)).length
  return `${tools.length - writes} read, ${writes} write`
}

function TokenForm({ open, onOpenChange, onCreated }) {
  const blank = { name: '', days: '90', tools: [...MCP_DEFAULT_TOOLS] }
  const [form, setForm] = useState(blank)
  const [errors, setErrors] = useState({})
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const close = () => {
    setForm(blank)
    setErrors({})
    onOpenChange(false)
  }
  const [save, saving] = useAction(async () => {
    const found = {}
    if (!form.name.trim()) found.name = 'Give the token a name.'
    if (!form.tools.length) found.tools = 'Choose at least one permission.'
    setErrors(found)
    if (Object.keys(found).length) return
    const created = await createMcpToken({ name: form.name.trim(), tools: form.tools, days: Number(form.days) })
    close()
    await onCreated({ ...created, name: form.name.trim() })
  })
  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="New access token"
      description="For apps that take a token instead of signing in, such as MCP Inspector. The token is shown once."
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      pending={saving}
      submitLabel="Create token"
    >
      <Field label="Name" error={errors.name}>
        <Input value={form.name} maxLength={60} placeholder="e.g. MCP Inspector" onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Expires">
        <Select value={form.days} onChange={(e) => set({ days: e.target.value })}>
          <option value="7">7 days</option>
          <option value="30">30 days</option>
          <option value="90">90 days</option>
          <option value="365">1 year</option>
        </Select>
      </Field>
      <ToolPicker value={form.tools} onChange={(tools) => set({ tools })} />
      {errors.tools && (
        <p role="alert" className="text-xs text-danger">
          {errors.tools}
        </p>
      )}
      <LockNote />
    </FormDialog>
  )
}

export function ConnectionsTab({ data, reload, goTo }) {
  const { enabled, connections } = data
  const confirm = useConfirm()
  const [creating, setCreating] = useState(false)
  const [secret, setSecret] = useState(null)
  const [revoke, revoking] = useAction(async (c) => {
    const ok = await confirm({
      title: `Revoke “${c.name}”?`,
      description: 'It loses access immediately. This cannot be undone: connect it again if you need it.',
      confirmLabel: 'Revoke access',
    })
    if (!ok) return
    await revokeConnection(c.id)
    toast.success('Access revoked')
    await reload()
  })
  const [regenerate, regenerating] = useAction(async (c) => {
    const ok = await confirm({
      title: `New token for “${c.name}”?`,
      description: 'The old token stops working immediately, so update the app that uses it.',
      confirmLabel: 'Regenerate',
    })
    if (!ok) return
    const out = await rotateMcpToken(c.id)
    setSecret({ ...out, name: c.name })
    await reload()
  })
  const [revokeAll, revokingAll] = useAction(async () => {
    const ok = await confirm({
      title: 'Revoke all access?',
      description: 'Every connected app and token loses access immediately. This cannot be undone.',
      confirmLabel: 'Revoke all',
    })
    if (!ok) return
    await revokeAllConnections()
    toast.success('All access revoked')
    await reload()
  })
  const busy = revoking || regenerating || revokingAll
  return (
    <div className="space-y-4">
      <SettingsSection headingAs="h2" title="Access">
        <McpSwitch enabled={enabled} reload={reload} />
      </SettingsSection>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Connected apps and tokens</h2>
        <div className="flex flex-wrap gap-2">
          {connections.length > 0 && (
            <Button variant="outline" size="sm" disabled={busy} onClick={revokeAll}>
              Revoke all access
            </Button>
          )}
          <Button size="sm" disabled={!enabled} onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New token
          </Button>
        </div>
      </div>
      {!enabled && <p className="text-xs text-muted-foreground">Turn on access above to connect an app or create a token.</p>}
      {!connections.length ? (
        <EmptyState
          icon={Plug}
          title="Nothing is connected"
          description="Apps that sign in with OAuth appear here after you approve them. For apps that take a token, create one."
          action={
            <Button variant="outline" onClick={() => goTo('guide')}>
              How to connect
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {connections.map((c) => {
            const state = STATE[connectionState(c)]
            const Icon = c.kind === 'token' ? KeyRound : Plug
            return (
              <li key={c.id}>
                <Card>
                  <CardContent className="space-y-2" data-testid="mcp-connection">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
                        <h3 className="break-all font-medium">{c.name}</h3>
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" onClick={() => goTo('permissions', { connection: c.id })}>
                          Permissions
                        </Button>
                        {c.kind === 'token' && (
                          <Button variant="outline" size="sm" disabled={busy || !enabled} onClick={() => regenerate(c)}>
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Regenerate
                          </Button>
                        )}
                        <Button variant="outline" size="sm" disabled={busy} onClick={() => revoke(c)}>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden /> Revoke
                        </Button>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {c.kind === 'token' ? 'Access token' : `Signs in with OAuth, returns to ${c.redirect_host}`} · {summary(c.tools)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Added {stamp(c.created_at)}
                      {c.expires_at ? ` · expires ${stamp(c.expires_at)}` : ''} · last used {ago(c.last_used_at)} · {c.request_count}{' '}
                      request
                      {Number(c.request_count) === 1 ? '' : 's'}
                    </p>
                  </CardContent>
                </Card>
              </li>
            )
          })}
        </ul>
      )}
      <TokenForm
        open={creating}
        onOpenChange={setCreating}
        onCreated={async (created) => {
          setSecret(created)
          await reload()
        }}
      />
      <SecretDialog
        open={Boolean(secret)}
        onClose={() => setSecret(null)}
        title="Your access token"
        intro={secret ? `Copy the token for “${secret.name}” now. Only its fingerprint is stored, so it cannot be shown again.` : ''}
        secret={secret?.token ?? ''}
      />
    </div>
  )
}

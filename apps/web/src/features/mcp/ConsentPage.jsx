// The consent step of an OAuth sign-in. The MCP server sends the browser here; the person, signed in and unlocked, decides what the app may do.
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ShieldCheck, TimerOff } from 'lucide-react'
import { MCP_DEFAULT_TOOLS } from '@lifetrack/core/mcpCatalog'
import { DataGate, EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { UnavailableState } from '@/features/developers/shared'
import { UnlockPanel } from '@/features/security/ModuleUnlock'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useAction } from '@/hooks/useAction'
import { useLoad } from '@/hooks/useLoad'
import { approveAuthRequest, denyAuthRequest, getAuthRequest, platformAvailable, setMcpEnabled } from '@/services/mcp'
import { LockNote, ToolPicker } from './ToolPicker'

/** Replaced in tests: jsdom cannot navigate. */
export const leave = { to: (url) => window.location.replace(url) }

const Gone = () => (
  <EmptyState
    icon={TimerOff}
    title="This request is no longer valid"
    description="It expires after 10 minutes and can be answered once. Start the connection again from the app you are connecting."
    action={
      <Link to="/integrations/mcp" className="text-sm font-medium text-mod-text underline underline-offset-2">
        Open MCP settings
      </Link>
    }
  />
)

function Consent({ id }) {
  const { data: request, loading, error, reload } = useLoad(() => getAuthRequest(id), [id])
  const [tools, setTools] = useState([...MCP_DEFAULT_TOOLS])
  const [done, setDone] = useState(false)
  const [enable, enabling] = useAction(async () => {
    await setMcpEnabled(true)
    await reload()
  })
  const [approve, approving] = useAction(async () => {
    const url = await approveAuthRequest(id, tools)
    setDone(true)
    leave.to(url)
  })
  const [deny, denying] = useAction(async () => {
    const url = await denyAuthRequest(id)
    setDone(true)
    if (url) leave.to(url)
  })
  const busy = approving || denying || done
  return (
    <DataGate loading={loading && !request} error={error?.message} onRetry={reload} skeleton="list">
      {!request ? (
        <Gone />
      ) : (
        <Card>
          <CardContent className="space-y-4">
            <div>
              <h1 className="break-words text-lg font-semibold">Connect “{request.client_name}” to LifeTrack?</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                The app chose that name itself. After you decide, you are sent to{' '}
                <strong className="break-all text-foreground">{new URL(request.redirect_uri).host}</strong>. Continue only if you started
                this connection there.
              </p>
            </div>
            {!request.enabled ? (
              <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
                <p className="text-[13px]">MCP access is turned off for your account, so no app can connect yet.</p>
                <Button size="sm" onClick={enable} loading={enabling}>
                  Turn on MCP access
                </Button>
              </div>
            ) : (
              <>
                <p className="text-sm">Choose what it may do. It starts with read access only.</p>
                <ToolPicker value={tools} onChange={setTools} disabled={busy} />
                <LockNote />
              </>
            )}
            <p className="text-xs text-muted-foreground">
              What the app reads is sent to its provider and handled under their terms. You can change or revoke this at any time in
              Settings.
            </p>
            {done && (
              <p role="status" className="text-sm">
                Done. You can close this page if it does not move on by itself.
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={deny} loading={denying} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={approve} loading={approving} disabled={busy || !request.enabled || !tools.length}>
                <ShieldCheck className="h-4 w-4" aria-hidden /> Approve
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </DataGate>
  )
}

/** With module locks there is no lock screen, but granting access still needs an unlocked session: ask for the PIN here. */
function Unlocked({ children }) {
  const { closed } = useModuleLocks()
  if (!closed.length) return children
  return (
    <div className="mx-auto max-w-sm text-center">
      <h1 className="text-lg font-semibold">Unlock to continue</h1>
      <p className="mt-1 text-sm text-muted-foreground">Connecting an app needs your PIN or fingerprint.</p>
      <UnlockPanel className="mt-5 w-full" />
    </div>
  )
}

export default function ConsentPage() {
  const [params] = useSearchParams()
  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-8">
      {platformAvailable() ? (
        <Unlocked>
          <Consent id={params.get('request')} />
        </Unlocked>
      ) : (
        <UnavailableState />
      )}
    </main>
  )
}

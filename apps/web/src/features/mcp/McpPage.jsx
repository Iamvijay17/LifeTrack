import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate } from '@/components/shared/states'
import { Segmented } from '@/components/ui/misc'
import { UnavailableState } from '@/features/developers/shared'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useLoad } from '@/hooks/useLoad'
import { getMcpOverview, platformAvailable } from '@/services/mcp'
import { ActivityTab } from './ActivityTab'
import { ConnectionsTab } from './ConnectionsTab'
import { GuideTab } from './GuideTab'
import { OverviewTab } from './OverviewTab'
import { PermissionsTab } from './PermissionsTab'

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'connections', label: 'Connections' },
  { value: 'permissions', label: 'Permissions' },
  { value: 'activity', label: 'Activity' },
  { value: 'guide', label: 'Connection guide' },
]

function Body({ tab, goTo, params }) {
  const { data, loading, error, reload } = useLoad(getMcpOverview, [])
  return (
    <DataGate loading={loading && !data} error={data ? undefined : error?.message} onRetry={reload} skeleton="list">
      {data && error && (
        <p role="alert" className="mb-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[13px] text-warning">
          Could not refresh, so this may be out of date. {error.message}{' '}
          <button type="button" className="font-medium underline underline-offset-2" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {data &&
        (tab === 'connections' ? (
          <ConnectionsTab data={data} reload={reload} goTo={goTo} />
        ) : tab === 'permissions' ? (
          <PermissionsTab data={data} reload={reload} goTo={goTo} selected={params.get('connection')} />
        ) : tab === 'activity' ? (
          <ActivityTab />
        ) : tab === 'guide' ? (
          <GuideTab data={data} goTo={goTo} />
        ) : (
          <OverviewTab data={data} reload={reload} goTo={goTo} />
        ))}
    </DataGate>
  )
}

/** Module locks leave the app open, but granting access still needs an unlocked session. */
function UnlockNotice() {
  const { closed, unlock } = useModuleLocks()
  if (!closed.length) return null
  return (
    <p role="status" className="mb-4 rounded-lg border border-border bg-surface-2/60 p-3 text-[13px] text-muted-foreground">
      Some modules are locked. Unlock to turn access on, create tokens or change permissions.{' '}
      <button type="button" className="font-medium text-mod-text underline underline-offset-2" onClick={() => unlock('*')}>
        Unlock
      </button>
    </p>
  )
}

export default function McpPage() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'overview'
  const goTo = (value, extra) => setParams(value === 'overview' ? {} : { tab: value, ...extra }, { replace: true })
  return (
    <>
      <PageHeader
        title="MCP Server"
        description="Let AI apps you already use, such as ChatGPT or Claude, work with your LifeTrack data. Off until you turn it on."
      />
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 overflow-x-auto print:hidden">
          <Segmented aria-label="MCP server section" value={tab} onChange={(v) => goTo(v)} options={TABS} />
        </div>
        <UnlockNotice />
        {platformAvailable() ? <Body tab={tab} goTo={goTo} params={params} /> : <UnavailableState />}
      </div>
    </>
  )
}

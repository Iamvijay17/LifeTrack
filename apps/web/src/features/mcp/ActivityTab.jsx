import { useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { toast } from 'sonner'
import { mcpTool } from '@lifetrack/core/mcpCatalog'
import { useConfirm } from '@/components/shared/Confirm'
import { DataGate, EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, Select } from '@/components/ui/form'
import { Badge } from '@/components/ui/misc'
import { stamp } from '@/features/developers/shared'
import { useAction } from '@/hooks/useAction'
import { useLoad } from '@/hooks/useLoad'
import { ACTIVITY_PAGE, clearMcpActivity, listMcpActivity } from '@/services/mcp'

const STATUS = {
  ok: { tone: 'success', label: 'Succeeded' },
  preview: { tone: 'neutral', label: 'Awaiting confirmation' },
  denied: { tone: 'warning', label: 'Refused' },
  error: { tone: 'danger', label: 'Failed' },
}

export function ActivityTab() {
  const confirm = useConfirm()
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const { data, loading, error, reload } = useLoad(() => listMcpActivity({ page, status }), [page, status])
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / ACTIVITY_PAGE))
  // The log can shrink under a later page (cleared elsewhere, or old entries purged): go back to the first one rather than show a dead end.
  const beyond = page > 0 && !loading && Boolean(error || (data && !data.rows.length))
  useEffect(() => {
    if (beyond) setPage(0)
  }, [beyond])
  const [clear, clearing] = useAction(async () => {
    const ok = await confirm({
      title: 'Clear the activity log?',
      description: 'This removes every entry. Changes to your data stay in Audit History.',
      confirmLabel: 'Clear log',
    })
    if (!ok) return
    await clearMcpActivity()
    toast.success('Activity log cleared')
    setPage(0)
    await reload()
  })
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Field label="Show" className="w-48">
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(0)
            }}
          >
            <option value="">Everything</option>
            {Object.entries(STATUS).map(([value, s]) => (
              <option key={value} value={value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={reload}>
            Refresh
          </Button>
          <Button variant="outline" size="sm" disabled={clearing || !data?.total} onClick={clear}>
            Clear log
          </Button>
        </div>
      </div>
      <DataGate loading={loading && !data} error={error?.message} onRetry={reload} skeleton="list">
        {!data?.rows.length ? (
          <EmptyState
            icon={History}
            title={status ? 'Nothing matches' : 'No activity yet'}
            description="The tools connected apps run are listed here, with whether they worked. What was sent and received is not stored."
          />
        ) : (
          <Card>
            <CardContent>
              <ul className="divide-y divide-border">
                {data.rows.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5" data-testid="mcp-activity">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="font-medium">{mcpTool(a.name)?.title ?? a.name}</span>
                        <Badge tone={STATUS[a.status]?.tone}>{STATUS[a.status]?.label ?? a.status}</Badge>
                        <Badge tone={a.operation === 'write' ? 'warning' : 'neutral'}>{a.operation === 'write' ? 'Write' : 'Read'}</Badge>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {a.client_name || 'Unnamed app'}
                        {a.kind === 'resource' ? ' · resource' : ''}
                        {a.detail ? ` · ${a.detail}` : a.error_code ? ` · ${a.error_code.replaceAll('_', ' ')}` : ''}
                      </p>
                    </div>
                    <time dateTime={a.created_at} className="shrink-0 text-xs text-muted-foreground">
                      {stamp(a.created_at)}
                    </time>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
        {pages > 1 && (
          <nav aria-label="Activity pages" className="mt-3 flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Newer
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {page + 1} of {pages}
            </span>
            <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
              Older
            </Button>
          </nav>
        )}
      </DataGate>
    </div>
  )
}

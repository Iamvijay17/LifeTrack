import { useNavigate } from 'react-router-dom'
import { Copy, Pencil, Trash2, Zap } from 'lucide-react'
import { isScheduleTrigger, triggerNode, triggerSummary, validateWorkflow } from '@lifetrack/core/automation'
import { nextSlot } from '@lifetrack/core/automationEngine'
import { fmtDateTime } from '@lifetrack/utils'
import { useSettings } from '@/hooks/useSettings'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/misc'
import { Switch } from '@/components/ui/form'
import { Menu } from '@/components/ui/menu'
import { relativeTime } from '@/lib/format'
import { statusMeta } from './format'

/** One workflow in the list: what starts it, whether it is on, how its last run went. */
export function WorkflowCard({ workflow: w, last, act }) {
  const nav = useNavigate()
  const { settings } = useSettings()
  const t = triggerNode(w.graph)
  const tz = w.timezone || settings.timezone
  const next = w.enabled && t && isScheduleTrigger(t.kind) ? nextSlot(t.kind, t.config, { tz, nowMs: Date.now() }) : null
  const problems = validateWorkflow(w).errors.length
  const s = last ? statusMeta(last.status) : null
  return (
    <Card interactive className="flex items-center gap-3 p-3.5">
      <span className="lt-icon-tile h-10 w-10 shrink-0 rounded-xl">
        <Zap className="h-4 w-4" aria-hidden />
      </span>
      <button type="button" onClick={() => nav(`/automation/${w.id}`)} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-semibold">{w.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{t ? triggerSummary(t.kind, t.config) : 'No trigger yet'}</span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {problems > 0 && <Badge tone="warning">Incomplete</Badge>}
          {next && <Badge tone="primary">Next: {fmtDateTime(new Date(next.at).toISOString(), tz)}</Badge>}
          {last?.source === 'server' && <Badge tone="neutral">Ran on the server</Badge>}
          {s ? (
            <Badge tone={s.tone}>
              {s.label} {relativeTime(last.created_at)}
            </Badge>
          ) : (
            <Badge>Never run</Badge>
          )}
        </span>
      </button>
      <Switch checked={w.enabled} onChange={(on) => act.toggle(w, on)} label={`${w.enabled ? 'Switch off' : 'Switch on'} ${w.name}`} />
      <Menu
        label={`Actions for ${w.name}`}
        items={[
          { label: 'Edit', icon: Pencil, onClick: () => nav(`/automation/${w.id}`) },
          { label: 'Duplicate', icon: Copy, onClick: () => act.duplicate(w) },
          { label: 'Delete', icon: Trash2, danger: true, onClick: () => act.remove(w) },
        ]}
      />
    </Card>
  )
}

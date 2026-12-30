import { useMemo, useState } from 'react'
import { Plus, Target } from 'lucide-react'
import { useContextMenu, usePageContextMenu } from '@/components/context-menu'
import { usePrompt } from '@/components/shared/Prompt'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, EmptyState, PageSkeleton } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { useTables } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { goalRows, goalSummary, PERIODS, visibleGoals } from '@/domain/goals'
import { GoalCard } from './GoalCard'
import { goalItems } from './contextMenu'
import { GoalStats } from './GoalStats'
import { Item, Leaving } from '@/components/motion/primitives'
import { lazyFile } from '@/lib/lazyFile'

// The form brings the validation library and the dashboard the chart library: the list of goals waits for neither.
const GoalDialog = lazyFile(() => import('./GoalDialog')).dialog('GoalDialog')
const GoalsDashboard = lazyFile(() => import('./GoalsDashboard')).part('default', <PageSkeleton variant="chart" />)

const TABS = [
  { value: 'active', label: 'Active' },
  { value: 'history', label: 'History' },
  { value: 'dashboard', label: 'Dashboard' },
]

export default function GoalsPage() {
  const today = useToday()
  const { settings } = useSettings()
  const { data, loading, error, refetch } = useTables('goals', 'milestones', 'study_sessions')
  const [tab, setTab] = useState('active')
  const [period, setPeriod] = useState('')
  const [dlg, setDlg] = useState({ open: false, goal: null })

  const rows = useMemo(() => goalRows(data.goals, data.milestones, data.study_sessions), [data.goals, data.milestones, data.study_sessions])
  const shown = useMemo(() => visibleGoals(rows, { tab, period }), [rows, tab, period])
  const summary = useMemo(() => goalSummary(rows, data.milestones, today), [rows, data.milestones, today])
  const newGoal = () => setDlg({ open: true, goal: null })
  const menu = useContextMenu()
  const ask = usePrompt()
  usePageContextMenu(() => [{ label: 'New goal', icon: Target, onSelect: newGoal }])
  const cardProps = (row) =>
    menu.bind(
      () =>
        goalItems(row.goal, {
          ask,
          onEdit: (goal) => setDlg({ open: true, goal }),
          progressText: `${row.progress.percent}% complete`,
        }),
      { label: `Actions for ${row.goal.title}` },
    )

  return (
    <>
      <PageHeader
        inline
        title="Goals & Milestones"
        description="Daily to yearly goals, broken into milestones."
        actions={
          <Button onClick={newGoal}>
            <Plus className="h-4 w-4" />
            New goal
          </Button>
        }
      />
      <DataGate loading={loading} error={error} onRetry={refetch}>
        <div className="space-y-4">
          <GoalStats summary={summary} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented value={tab} onChange={setTab} options={TABS} />
            {tab !== 'dashboard' && (
              <Select aria-label="Filter by type" className="w-36" value={period} onChange={(e) => setPeriod(e.target.value)}>
                <option value="">All types</option>
                {PERIODS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
          </div>
          {tab === 'dashboard' ? (
            <GoalsDashboard
              goals={data.goals}
              milestones={data.milestones}
              sessions={data.study_sessions}
              today={today}
              settings={settings}
            />
          ) : shown.length === 0 ? (
            <EmptyState
              icon={Target}
              title={tab === 'active' ? 'No active goals' : 'No completed or archived goals yet'}
              description={
                tab === 'active'
                  ? 'Set a goal, break it into milestones and watch the progress bar fill.'
                  : 'Finished goals are kept here as your history.'
              }
              action={tab === 'active' ? <Button onClick={newGoal}>Create a goal</Button> : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Leaving>
                {shown.map((row) => (
                  <Item key={row.goal.id} className="grid grid-cols-1">
                    <GoalCard row={row} today={today} cardProps={cardProps(row)} onEdit={(goal) => setDlg({ open: true, goal })} />
                  </Item>
                ))}
              </Leaving>
            </div>
          )}
        </div>
      </DataGate>
      <GoalDialog open={dlg.open} goal={dlg.goal} today={today} onOpenChange={(o) => setDlg((d) => ({ ...d, open: o }))} />
    </>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams } from 'expo-router'
import { isScheduleTrigger, triggerNode, triggerSummary, validateWorkflow, fromTemplate, TEMPLATES } from '@lifetrack/core/automation'
import { nextSlot } from '@lifetrack/core/automationEngine'
import { asLabel, compareText, fmtDateTime } from '@lifetrack/utils'
import { relTime } from '@lifetrack/core/dashboard'
import { api } from '../../../src/data/client'
import { useTables } from '../../../src/hooks/useTables'
import { useSettings } from '../../../src/hooks/useSettings'
import { useToday } from '../../../src/hooks/useToday'
import { useAction } from '../../../src/hooks/useAction'
import { useRemove } from '../../../src/hooks/useRemove'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { Badge, DataGate, EmptyState, SavedSwitch, Segmented, pullToRefresh } from '../../../src/ui/controls'
import { Card, Txt } from '../../../src/ui'
import type { RowOf } from '../../../src/data/rows'

const TABS = ['routines', 'history', 'add'] as const
type Tab = (typeof TABS)[number]
const TONE: Record<string, 'success' | 'danger' | 'neutral' | 'primary'> = { completed: 'success', failed: 'danger', skipped: 'neutral', running: 'primary', pending: 'neutral' }

/**
 * Routines: switch the automation workflows on and off, see how they ran, retry a failed run, and add one from a ready-made routine.
 * Building a workflow from scratch (the canvas) stays on the web. They run on the server when the `run-automations` function is scheduled
 * (docs/ROUTINE_AUTOMATION.md); this screen says plainly when that has not happened yet, instead of implying they run on their own.
 */
export default function Routines() {
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  const { data, loading, refreshing, error, refetch } = useTables('automation_workflows', 'automation_executions')
  const [tab, setTab] = useState<Tab>('routines')
  const asked = useLocalSearchParams<{ tab?: string }>()?.tab // "Routine failed" opens on the history, where it can be retried
  useEffect(() => { const named = TABS.find((t) => t === asked); if (named) setTab(named) }, [asked])
  const [menu, setMenu] = useState<RowOf<'automation_workflows'> | { run: RowOf<'automation_executions'> } | null>(null)
  const [toggle] = useAction((w: RowOf<'automation_workflows'>, on: boolean) => api.setWorkflowEnabled(w, on))
  const [pause] = useAction((paused: boolean) => api.setAutomationsPaused(paused))
  const [del] = useRemove('automation_workflows')
  const [retry] = useAction((id: string) => api.retryExecution(id, { today, nowMs: Date.now() }))
  const [add, , adding] = useAction(async (key: string) => {
    const seed = fromTemplate(key)!
    await api.saveWorkflow(null, { name: seed.name, description: seed.description, graph: seed.graph, template_key: key, ...(seed.notify_on ? { notify_on: seed.notify_on } : {}) })
    setTab('routines')
  }, { per: (key) => key })

  const workflows = useMemo(() => [...data.automation_workflows].sort((a, b) => compareText(b.updated_at, a.updated_at)), [data.automation_workflows])
  const runs = useMemo(() => [...data.automation_executions].sort((a, b) => compareText(b.created_at, a.created_at)).slice(0, 40), [data.automation_executions])
  const lastRun = useMemo(() => { const m = new Map<string, RowOf<'automation_executions'>>(); for (const e of runs) if (e.workflow_id && !m.has(e.workflow_id)) m.set(e.workflow_id, e); return m }, [runs])
  const lastServer = data.automation_executions.find((e) => e.source === 'server')
  const paused = !!settings.automation_prefs?.paused
  const routineTemplates = TEMPLATES.filter((t) => t.group === 'Routines')

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Routines" />
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Txt variant="heading">{paused ? 'All routines are paused' : 'Routines are on'}</Txt>
              <Txt variant="small" muted>
                {paused ? 'Nothing new starts until you resume. Runs already started finish.' : lastServer ? `Running on the server, even with the app closed (last server run ${relTime(lastServer.created_at)}).` : 'They run while LifeTrack is open. To run them with the app closed, set up the server job (see docs/ROUTINE_AUTOMATION.md).'}
              </Txt>
            </View>
            {/* It says what the switch does: beside "Routines are on", one that is off would look like the opposite. */}
            <View style={{ alignItems: 'center', gap: 4 }}><Txt variant="small">Pause all</Txt><SavedSwitch label="Pause all routines" value={paused} onChange={(v) => pause(v)} /></View>
          </View>
        </Card>
        <Segmented value={tab} onChange={setTab} options={[{ value: 'routines', label: 'Routines' }, { value: 'history', label: 'History' }, { value: 'add', label: 'Add' }]} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          {tab === 'routines' ? (workflows.length === 0
            ? <EmptyState title="No routines yet" description="Add a ready-made one: a weekly goals plan, a month-end report, a daily checklist." action={{ label: 'Browse routines', onPress: () => setTab('add') }} />
            : workflows.map((w) => {
              const t = triggerNode(w.graph)
              const tz = w.timezone || settings.timezone
              const next = w.enabled && t && isScheduleTrigger(t.kind) ? nextSlot(t.kind, t.config, { tz, nowMs: Date.now() }) : null
              const last = lastRun.get(w.id)
              const problems = validateWorkflow(w).errors.length
              return (
                <Card key={w.id} onPress={() => setMenu(w)}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <SavedSwitch label={`${w.enabled ? 'Switch off' : 'Switch on'} ${w.name}`} value={w.enabled} disabled={problems > 0 && !w.enabled} onChange={(v) => toggle(w, v)} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{w.name}</Text>
                      <Txt variant="small" muted>{t ? triggerSummary(t.kind, t.config) : 'No trigger yet'}</Txt>
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {problems > 0 ? <Badge tone="warning">Incomplete</Badge> : null}
                    {next ? <Badge tone="primary">{`Next: ${fmtDateTime(new Date(next.at).toISOString(), tz)}`}</Badge> : null}
                    {last ? <Badge tone={TONE[last.status] ?? 'neutral'}>{`${asLabel(last.status)} ${relTime(last.created_at)}`}</Badge> : <Badge>Never run</Badge>}
                  </View>
                </Card>
              )
            })) : null}

          {tab === 'history' ? (runs.length === 0
            ? <EmptyState title="Nothing has run yet" description="Runs show up here as they happen, with what went wrong when one fails." />
            : runs.map((e) => (
              <Card key={e.id} onPress={e.status === 'failed' && e.retryable ? () => setMenu({ run: e }) : undefined}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{e.workflow_name || 'Deleted routine'}</Text>
                  <Badge tone={TONE[e.status] ?? 'neutral'}>{asLabel(e.status)}</Badge>
                </View>
                <Txt variant="small" muted>{`${e.trigger_info?.label || e.trigger_kind} · ${relTime(e.created_at)}${e.source === 'server' ? ' · on the server' : ''}`}</Txt>
                {e.status === 'failed' && e.error ? <Txt variant="small">{e.error}{e.retryable ? ' Tap to retry.' : ''}</Txt> : null}
                {e.status === 'skipped' && e.reason ? <Txt variant="small" muted>{e.reason}</Txt> : null}
              </Card>
            ))) : null}

          {tab === 'add' ? (<>
            <Txt variant="small" muted>Added switched off. Switch one on when you are happy with it. Editing the steps is done on the web.</Txt>
            {routineTemplates.map((t) => (
              <Card key={t.key} onPress={() => { add(t.key) }}>
                <Text style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{t.name}</Text>
                <Txt variant="small" muted>{adding(t.key) ? 'Adding…' : t.description}</Txt>
              </Card>
            ))}
          </>) : null}
        </DataGate>
      </ScrollView>
      <ActionSheet visible={!!menu} title={!menu ? '' : 'run' in menu ? 'Failed run' : menu.name} onClose={() => setMenu(null)} actions={menu ? ('run' in menu ? [
        { label: 'Retry from the failed step', onPress: () => retry(menu.run.id) },
      ] : [
        { label: menu.enabled ? 'Switch off' : 'Switch on', hidden: !menu.enabled && validateWorkflow(menu).errors.length > 0, onPress: () => toggle(menu, !menu.enabled) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this routine?', 'Its past runs stay in the history.')) del(menu.id) } },
      ]) : []} />
    </SafeAreaView>
  )
}

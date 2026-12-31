import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { asLabel, fmtDay, fmtDuration, plural } from '@lifetrack/utils'
import { goalProgress, isGoalOverdue, isStudyGoal, sessionName, studyOverview, topicRevision, topicTotals } from '@lifetrack/core/learning'
import { store } from '../../../src/data/client'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useTables } from '../../../src/hooks/useTables'
import { useSettings } from '../../../src/hooks/useSettings'
import { useToday } from '../../../src/hooks/useToday'
import { useAction } from '../../../src/hooks/useAction'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { LearningGoalForm, SessionForm, TopicForm } from '../../../src/features/learning/forms'
import { StudyTimer } from '../../../src/features/learning/StudyTimer'
import { BarChart } from '../../../src/ui/charts'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { details } from '../../../src/ui/details'
import { Badge, DataGate, EmptyState, ProgressBar, Segmented, StatTile, pullToRefresh } from '../../../src/ui/controls'
import { AnimatedNumber, Hero, ProgressRing } from '../../../src/ui/motion'
import { Button, Card, Txt } from '../../../src/ui'
import type { RowOf } from '../../../src/data/rows'
import type { TopicTotal } from '../../../src/lib/coreTypes'

type Tab = 'overview' | 'goals' | 'topics' | 'sessions'
const PAGE = 100
type Menu = { kind: 'goal'; item: RowOf<'goals'> } | { kind: 'topic'; item: RowOf<'learning_topics'> } | { kind: 'session'; item: RowOf<'study_sessions'> }

export default function Learning() {
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('study_sessions', 'goals', 'learning_topics')
  const [tab, setTab] = useState<Tab>('overview')
  const [goalForm, setGoalForm] = useState<{ open: boolean; goal: RowOf<'goals'> | null }>({ open: false, goal: null })
  const [sessForm, setSessForm] = useState<{ open: boolean; session: RowOf<'study_sessions'> | null }>({ open: false, session: null })
  const [topicForm, setTopicForm] = useState<{ open: boolean; topic: RowOf<'learning_topics'> | null }>({ open: false, topic: null })
  const [menu, setMenu] = useState<Menu | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [del] = useAction((table: string, id: string) => store.remove(table, id), { errorTitle: 'Could not delete' })

  const topics = data.learning_topics.filter((t) => !t.archived)
  const sessions = data.study_sessions
  useOpenRecord({ loading, unconfirmed, error, refetch }, {
    // One that is still running is the timer on the overview, not yet a session in the list.
    study: { rows: sessions, open: (s) => { if (s.status !== 'completed') { setTab('overview'); return } setTab('sessions'); setMenu({ kind: 'session', item: s }) } },
    topic: { rows: data.learning_topics, open: (t) => { setTab('topics'); setMenu({ kind: 'topic', item: t }) } },
  })
  const studyGoals = useMemo(() => data.goals.filter(isStudyGoal), [data.goals])
  const o = useMemo(() => studyOverview(sessions, data.goals, today, settings.week_starts_on), [sessions, data.goals, today, settings.week_starts_on])
  const totals = useMemo((): TopicTotal[] => topicTotals(topics, sessions), [topics, sessions])
  const groups = [...new Set(topics.map((t) => t.group_name))] as string[]
  const target = settings.daily_study_target_minutes
  const weekData = o.week.map((w) => ({ label: fmtDay(w.d, 'EEE'), value: w.hours }))

  const menuActions = !menu ? [] : menu.kind === 'goal' ? [
      { label: 'Edit', onPress: () => setGoalForm({ open: true, goal: menu.item }) },
      { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this goal?', 'Study sessions stay in your history.')) del('goals', menu.item.id) } },
  ] : menu.kind === 'topic' ? [
      { label: 'Edit notes & revisions', onPress: () => setTopicForm({ open: true, topic: menu.item }) },
      { label: 'Delete', destructive: true, onPress: async () => { if (await confirm(`Delete ${menu.item.name}?`, 'Past sessions stay, but lose their topic link.')) del('learning_topics', menu.item.id) } },
  ] : [
      { label: 'Edit', onPress: () => setSessForm({ open: true, session: menu.item }) },
      { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this session?', `${fmtDuration((menu.item.duration_seconds ?? 0) / 60)} of study time will be removed.`)) del('study_sessions', menu.item.id) } },
  ]

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Career & Learning" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Button title="Log session" variant="ghost" onPress={() => setSessForm({ open: true, session: null })} /></View>
          <View style={{ flex: 1 }}><Button title="New goal" onPress={() => setGoalForm({ open: true, goal: null })} /></View>
        </View>
        <DataGate loading={loading} error={error} onRetry={refetch}>
          <Hero>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <ProgressRing value={target ? Math.min(100, (o.todayMin / target) * 100) : null} size={96} stroke={10} label="Study time against today's target" />
              <View style={{ flex: 1 }}>
                <Txt variant="small" muted>Today</Txt>
                <AnimatedNumber value={fmtDuration(o.todayMin)} style={{ color: colors.foreground, fontSize: 32, fontWeight: '700', letterSpacing: -1 }} />
                <Txt variant="small" muted>{target ? `target ${fmtDuration(target)}` : 'no daily target set'}</Txt>
              </View>
            </View>
          </Hero>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <StatTile label="This week" value={fmtDuration(o.weekMin)} sub={`${o.activeDays} active days`} />
            <StatTile label="DSA problems" value={o.problems} sub="all time" />
            <StatTile label="Active goals" value={studyGoals.filter((g) => g.status === 'active').length} sub={`${studyGoals.filter((g) => g.status === 'completed').length} completed`} />
          </View>
          <Segmented value={tab} onChange={setTab} options={[{ value: 'overview', label: 'Overview' }, { value: 'goals', label: 'Goals' }, { value: 'topics', label: 'Topics' }, { value: 'sessions', label: 'Sessions' }]} />

          {tab === 'overview' ? (<>
            <StudyTimer running={o.running} goals={data.goals} topics={topics} today={today} />
            <Card><Txt variant="heading">This week (hours)</Txt><BarChart data={weekData} unit="h" summary={`Hours studied this week: ${weekData.map((d) => `${d.label} ${d.value}`).join(', ')}`} /></Card>
          </>) : null}

          {tab === 'goals' ? (studyGoals.length === 0
            ? <EmptyState title="No goals yet" description="Set a target in hours, then log sessions against it to see real progress." action={{ label: 'Create a goal', onPress: () => setGoalForm({ open: true, goal: null }) }} />
            : studyGoals.map((g) => {
              const p = goalProgress(g, sessions)
              const overdue = isGoalOverdue(g, today)
              return (
                <Card key={g.id} onPress={() => setMenu({ kind: 'goal', item: g })}>
                  <Text style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{g.title}</Text>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginVertical: 6 }}>
                    <Badge tone="primary">{g.category}</Badge>
                    {g.status !== 'active' ? <Badge tone={g.status === 'completed' ? 'success' : 'neutral'}>{asLabel(g.status)}</Badge> : null}
                    {g.due_date ? <Badge tone={overdue ? 'danger' : 'neutral'}>{fmtDay(g.due_date, 'd MMM')}</Badge> : null}
                  </View>
                  <ProgressBar value={p.percent ?? 0} color={(p.percent ?? 0) >= 100 ? colors.success : colors.primary} label={g.title} />
                  <Txt variant="small" muted>{fmtDuration(p.done)} {p.target ? `of ${fmtDuration(p.target)} · ${p.percent}%` : '· no target set'}</Txt>
                </Card>
              )
            })) : null}

          {tab === 'topics' ? (<>
            <Button title="Add topic" variant="ghost" onPress={() => setTopicForm({ open: true, topic: null })} />
            {groups.length === 0 ? <EmptyState title="No topics yet" description="Default topics are created on first sign-in. Add your own any time." /> : null}
            {groups.map((grp) => (
              <View key={grp} style={{ gap: 8 }}>
                <Text accessibilityRole="header" style={{ color: colors.mutedForeground, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 }}>{grp}</Text>
                {totals.filter((t) => t.topic.group_name === grp).map(({ topic, minutes, problems }) => {
                  const { next, due } = topicRevision(topic, today)
                  return (
                    <Card key={topic.id} onPress={() => setMenu({ kind: 'topic', item: topic })}>
                      <Text style={{ color: colors.foreground, fontWeight: '600' }}>{topic.name}</Text>
                      <Txt variant="small" muted>{minutes > 0 ? fmtDuration(minutes) : 'No time logged'}{problems > 0 ? ` · ${plural(problems, 'problem')}` : ''}</Txt>
                      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                        {due ? <Badge tone="warning">Revise today</Badge> : null}
                        {next && !due ? <Badge>Revise {fmtDay(next, 'd MMM')}</Badge> : null}
                        {topic.notes ? <Badge>Has notes</Badge> : null}
                      </View>
                    </Card>
                  )
                })}
              </View>
            ))}
          </>) : null}

          {tab === 'sessions' ? (o.history.length === 0
            ? <EmptyState title="No completed sessions yet" description="Use the timer or log a session manually. Running timers don't count until you save them." />
            : (<>
              {o.history.slice(0, limit).map((s) => {
                const name = sessionName(s, data.goals, topics), length = fmtDuration(s.duration_seconds / 60), problems = s.problems_solved > 0 && plural(s.problems_solved, 'problem')
                return (
                  <Pressable key={s.id} accessibilityRole="button" accessibilityLabel={`Session actions: ${name}`} accessibilityValue={details(length, fmtDay(s.session_date), problems, s.notes)} onPress={() => setMenu({ kind: 'session', item: s })}>
                    <Card>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                        <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '600', flex: 1 }}>{name}</Text>
                        <Text style={{ color: colors.foreground, fontVariant: ['tabular-nums'] }}>{length}</Text>
                      </View>
                      <Txt variant="small" muted>{fmtDay(s.session_date)} · {s.source === 'timer' ? 'Timer' : 'Manual'}{problems ? ` · ${problems}` : ''}</Txt>
                      {s.notes ? <Txt variant="small" muted>{s.notes}</Txt> : null}
                    </Card>
                  </Pressable>
                )
              })}
              {o.history.length > limit ? <Button title={`Show more (${o.history.length - limit})`} variant="ghost" onPress={() => setLimit(limit + PAGE)} /> : null}
            </>)) : null}
        </DataGate>
      </ScrollView>
      <ActionSheet visible={!!menu} title={!menu ? '' : menu.kind === 'session' ? 'Session' : menu.kind === 'goal' ? menu.item.title : menu.item.name} onClose={() => setMenu(null)} actions={menuActions} />
      <LearningGoalForm visible={goalForm.open} goal={goalForm.goal} topics={topics} onClose={() => setGoalForm({ open: false, goal: null })} />
      <SessionForm visible={sessForm.open} session={sessForm.session} goals={data.goals} topics={topics} today={today} onClose={() => setSessForm({ open: false, session: null })} />
      <TopicForm visible={topicForm.open} topic={topicForm.topic} groups={groups} today={today} onClose={() => setTopicForm({ open: false, topic: null })} />
    </SafeAreaView>
  )
}

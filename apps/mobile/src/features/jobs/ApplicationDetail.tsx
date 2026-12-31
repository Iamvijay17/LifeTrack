import { useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { asLabel, fmtDateTime, fmtDay, dateStrInTz, paiseToLpa, uid } from '@lifetrack/utils'
import { isSafeUrl } from '@lifetrack/core/notes'
import { DEFAULT_PREP, applicationEvents, applicationHistory, interviewTone, prepProgress, statusTone } from '@lifetrack/core/jobs'
import { api, store } from '../../data/client'
import { saveOnNewest } from '../../hooks/saveOnNewest'
import { useAction } from '../../hooks/useAction'
import { useRemove } from '../../hooks/useRemove'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useWanted } from '../../hooks/useWanted'
import { openLink } from '../../lib/openLink'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet, afterSheetClose } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { Badge, Chip, ProgressBar } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'
import { JOB_LABEL, STATUSES, type JobStatus } from './status'

type Prep = RowOf<'job_applications'>['prep_checklist'][number]

export const StatusBadge = ({ status }: { status: string }) => <Badge tone={statusTone(status)}>{JOB_LABEL[status]}</Badge>

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  const { colors } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" style={{ color: colors.mutedForeground, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 }}>{title}</Text>
        {action}
      </View>
      {children}
    </View>
  )
}

/** How far an application is. The stage that is tapped is marked at once, and goes back if it could not be saved. */
function Stages({ app, today }: { app: RowOf<'job_applications'>; today: string }) {
  const [move] = useAction((s: JobStatus) => api.setApplicationStatus(app, s, today))
  const [stage, want, saving] = useWanted<string>(app.status)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {STATUSES.map((s) => <Chip key={s} label={JOB_LABEL[s]} selected={stage === s} onPress={() => { if (!saving && stage !== s) want(s, move(s)) }} />)}
    </View>
  )
}

/** One thing to prepare. `onDone` gives the save back: its box shows the tick at once. */
function PrepItem({ item, onDone, onRemove }: { item: Prep; onDone: (done: boolean) => unknown; onRemove: () => void }) {
  const { colors } = useTheme()
  const [done, want, saving] = useWanted(!!item.done)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={item.text} onPress={() => { if (!saving) want(!done, onDone(!done)) }} style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: done ? colors.success : colors.mutedForeground, backgroundColor: done ? colors.success : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{done ? <Text style={{ color: '#fff', fontSize: 12 }}>✓</Text> : null}</View>
        <Text style={{ flex: 1, color: done ? colors.mutedForeground : colors.foreground, textDecorationLine: done ? 'line-through' : 'none' }}>{item.text}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.text}`} onPress={onRemove} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.mutedForeground, fontSize: 16 }}>✕</Text></Pressable>
    </View>
  )
}

export function ApplicationDetail({ app, history, events, tz, today, onClose, onEdit, onSchedule, onEditInterview }: { app: RowOf<'job_applications'> | null; history: RowOf<'application_history'>[]; events: RowOf<'interview_events'>[]; tz: string; today: string; onClose: () => void; onEdit: (a: RowOf<'job_applications'>) => void; onSchedule: (appId: string) => void; onEditInterview: (e: RowOf<'interview_events'>) => void }) {
  const { colors } = useTheme()
  const [draft, setDraft] = useState({ id: '', text: '' }) // the prep item being typed, and the application it is for
  const failed = useRef({ id: '', text: '' }) // an item that could not be saved. It may have arrived all the same, so the same text keeps its id.
  const [del] = useSheetSave(app?.id, onClose, async () => { await store.remove('job_applications', app!.id); return true }, { errorTitle: 'Could not delete' })
  // The list is saved whole, so each change is made on the list as the account has it by then: what another device added or ticked stays. `what` names the
  // change: only a repeat of the same one is ignored while it is on its way.
  const [savePrep] = useAction((_what: string, change: (list: Prep[]) => Prep[]) => saveOnNewest('job_applications', (row) => ({ prep_checklist: change(row?.prep_checklist ?? []) }), app!.id), { per: (what) => what })
  const [delEvent] = useRemove('interview_events')
  if (!app) return <Sheet visible={false} title="" onClose={onClose}>{null}</Sheet>
  const checklist: Prep[] = app.prep_checklist ?? []
  const newItem = draft.id === app.id ? draft.text : ''
  const addItem = async () => {
    const text = newItem.trim()
    if (!text) return
    const item = { id: failed.current.text === text ? failed.current.id : uid(), text, done: false }
    // The text stays until it is saved. By then the next one may be there.
    if (await savePrep(`add ${text}`, (l) => (l.some((i) => i.id === item.id) ? l : [...l, item]))) setDraft((d) => (d.id === app.id && d.text.trim() === text ? { id: '', text: '' } : d))
    else failed.current = item
  }
  const addTemplate = () => {
    const items = (DEFAULT_PREP as string[]).map((text) => ({ id: uid(), text, done: false }))
    return savePrep('template', (l) => [...l, ...items.filter((i) => !l.some((x) => x.text === i.text))])
  }
  const prep = prepProgress(checklist)
  const hist: RowOf<'application_history'>[] = applicationHistory(app.id, history)
  const evs: RowOf<'interview_events'>[] = applicationEvents(app.id, events)
  const facts = [['Location', app.location], ['Package', app.salary_paise != null ? `${paiseToLpa(app.salary_paise)} LPA` : ''], ['Applied', app.applied_date && fmtDay(app.applied_date, 'd MMM yyyy')], ['Source', app.source], ['Contact', app.contact_person], ['Follow-up', app.followup_date && fmtDay(app.followup_date, 'd MMM yyyy')], ['Resume', app.resume_version]].filter(([, v]) => v)
  return (
    <Sheet visible title={app.company} onClose={onClose}>
      <Txt muted>{app.job_title}</Txt>
      <Section title="Status">
        <Stages key={app.id} app={app} today={today} />
      </Section>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 100 }}><Button title="Edit" variant="ghost" onPress={() => { onClose(); afterSheetClose(() => onEdit(app)) }} /></View>
        {isSafeUrl(app.jd_url ?? '') ? <View style={{ flex: 1, minWidth: 100 }}><Button title="Job post" variant="ghost" onPress={() => openLink(app.jd_url)} /></View> : null}
        <View style={{ flex: 1, minWidth: 100 }}><Button title="Delete" variant="danger" onPress={async () => { if (await confirm(`Delete ${app.company}?`, 'This also deletes its status history and interviews.')) del() }} /></View>
      </View>
      {facts.length ? <View style={{ gap: 6 }}>{facts.map(([k, v]) => <View key={k as string} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Txt variant="small" muted>{k}</Txt><Txt variant="small">{v}</Txt></View>)}</View> : null}
      {app.notes ? <View style={{ backgroundColor: colors.muted, borderRadius: 8, padding: 12 }}><Txt>{app.notes}</Txt></View> : null}

      <Section title="Interviews" action={<Button title="＋ Schedule" variant="ghost" onPress={() => { onClose(); afterSheetClose(() => onSchedule(app.id)) }} />}>
        {evs.length === 0 ? <Txt muted>No interviews scheduled.</Txt> : evs.map((e) => (
          <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Edit interview ${e.round_name}`} onPress={() => { onClose(); afterSheetClose(() => onEditInterview(e)) }} style={{ flex: 1 }}>
              <Text style={{ color: colors.foreground, fontWeight: '600' }}>{e.round_name}</Text>
              <Txt variant="small" muted>{fmtDateTime(e.scheduled_at, tz)} · {e.mode}</Txt>
            </Pressable>
            <Badge tone={interviewTone(e.status)}>{asLabel(e.status)}</Badge>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove interview ${e.round_name}`} onPress={async () => { if (await confirm('Remove this interview?')) delEvent(e.id) }} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: colors.mutedForeground, fontSize: 18 }}>✕</Text>
            </Pressable>
          </View>
        ))}
      </Section>

      <Section title={`Preparation${checklist.length ? ` (${prep.done}/${prep.total} · ${prep.percent}%)` : ''}`} action={checklist.length === 0 ? <Button title="Use template" variant="ghost" onPress={addTemplate} /> : undefined}>
        {checklist.length ? <ProgressBar value={prep.percent} label="Preparation progress" /> : null}
        {checklist.map((i) => (
          <PrepItem key={i.id} item={i} onDone={(done) => savePrep(i.id, (l) => l.map((x) => (x.id === i.id ? { ...x, done } : x)))}
            onRemove={async () => { if (await confirm('Remove this item?', i.text, 'Remove')) savePrep(`remove ${i.id}`, (l) => l.filter((x) => x.id !== i.id)) }} />
        ))}
        <Field label="New prep item" value={newItem} onChangeText={(text) => setDraft({ id: app.id, text })} placeholder="Add a prep item" returnKeyType="done" submitBehavior="submit" onSubmitEditing={addItem} />
      </Section>

      <Section title="Status history">
        {hist.length === 0 ? <Txt muted>History is recorded automatically from now on.</Txt> : hist.map((h) => (
          <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {h.from_status ? <><StatusBadge status={h.from_status} /><Text style={{ color: colors.mutedForeground }}>→</Text></> : <Txt variant="small" muted>Created as</Txt>}
            <StatusBadge status={h.to_status} />
            <Txt variant="small" muted>{fmtDay(dateStrInTz(h.changed_at, tz), 'd MMM yyyy')}</Txt>
          </View>
        ))}
      </Section>
    </Sheet>
  )
}

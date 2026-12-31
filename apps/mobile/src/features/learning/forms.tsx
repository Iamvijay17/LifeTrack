import { useEffect } from 'react'
import { parseRevisionDates, parseStudyTarget } from '@lifetrack/core/learning'
import { blankLearningGoal, blankSession, blankTopic, learningGoalFormSchema, learningGoalToForm, learningGoalToPayload, sessionFormSchema, sessionFormToPayload, sessionToForm, topicFormSchema, topicToForm, topicToPayload } from '@lifetrack/schemas'
import { api } from '../../data/client'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { Sheet } from '../../ui/Sheet'
import { ChipGroup, DateField, SelectField } from '../../ui/controls'
import { Button, Field } from '../../ui'
import { studyTargetOptions } from './StudyTimer'
import type { RowOf } from '../../data/rows'

const multiline = { multiline: true, numberOfLines: 3, style: { minHeight: 80, textAlignVertical: 'top' as const, paddingTop: 12 } }

export function SessionForm({ visible, session, goals, topics, today, onClose }: { visible: boolean; session: RowOf<'study_sessions'> | null; goals: RowOf<'goals'>[]; topics: RowOf<'learning_topics'>[]; today: string; onClose: () => void }) {
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(sessionFormSchema(today), blankSession(today))
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(session ? sessionToForm(session) : blankSession(today), session) }, [visible, session?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const toRow = (x: NonNullable<typeof v>) => sessionFormToPayload(x, parseStudyTarget(x.target, goals), !!session)
    const row = toRow(v)
    if (session) await api.saveEdit('study_sessions', edit(toRow), row); else await api.addRow('study_sessions', newId, row)
    return true
  })
  const chain = useFieldChain(['minutes', 'problems', 'notes'])
  return (
    <Sheet visible={visible} title={session ? 'Edit session' : 'Log a study session'} onClose={onClose} {...guard} saving={pending} footer={<Button title={session ? 'Save changes' : 'Log session'} onPress={save} loading={pending} />}>
      <SelectField label="Studied" value={values.target} options={studyTargetOptions(goals, topics)} onChange={(v) => set('target', v)} />
      <DateField label="Date" value={values.session_date} onChange={(v) => set('session_date', v)} error={errors.session_date} />
      <Field label="Minutes" {...chain('minutes')} value={String(values.minutes ?? '')} onChangeText={(t) => set('minutes', t as unknown as number)} error={errors.minutes} keyboardType="number-pad" />
      <Field label="DSA problems solved" {...chain('problems')} value={String(values.problems_solved ?? '')} onChangeText={(t) => set('problems_solved', t as unknown as number)} error={errors.problems_solved} keyboardType="number-pad" />
      <Field label="Notes" {...chain('notes')} value={values.notes} onChangeText={(t) => set('notes', t)} {...multiline} />
    </Sheet>
  )
}

export function LearningGoalForm({ visible, goal, topics, onClose }: { visible: boolean; goal: RowOf<'goals'> | null; topics: RowOf<'learning_topics'>[]; onClose: () => void }) {
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(learningGoalFormSchema, blankLearningGoal())
  useEffect(() => { if (visible) reset(goal ? learningGoalToForm(goal) : blankLearningGoal(), goal) }, [visible, goal?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const row = learningGoalToPayload(v, topics)
    if (goal) await api.saveEdit('goals', edit((x) => learningGoalToPayload(x, topics)), row); else await api.addRow('goals', newId, row)
    return true
  })
  return (
    <Sheet visible={visible} title={goal ? 'Edit goal' : 'New learning goal'} onClose={onClose} {...guard} saving={pending} footer={<Button title={goal ? 'Save changes' : 'Create goal'} onPress={save} loading={pending} />}>
      <Field label="Goal" value={values.title} onChangeText={(t) => set('title', t)} error={errors.title} placeholder="e.g. Finish React fundamentals" autoFocus={!goal} maxLength={120} />
      <SelectField label="Related topic (optional)" value={values.topic_id} onChange={(v) => set('topic_id', v)} options={[{ value: '', label: '—' }, ...topics.filter((t) => !t.archived).map((t) => ({ value: t.id, label: t.name, group: t.group_name }))]} />
      <Field label="Target hours" value={String(values.target_hours ?? '')} onChangeText={(t) => set('target_hours', t as unknown as number)} error={errors.target_hours} keyboardType="decimal-pad" />
      <DateField label="Due date" value={values.due_date} onChange={(v) => set('due_date', v)} error={errors.due_date} clearable />
      {goal ? <ChipGroup label="Status" value={values.status} options={[{ value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'archived', label: 'Archived' }]} onChange={(v) => set('status', v)} /> : null}
      <Field label="Notes" value={values.notes} onChangeText={(t) => set('notes', t)} {...multiline} />
    </Sheet>
  )
}

export function TopicForm({ visible, topic, groups, today, onClose }: { visible: boolean; topic: RowOf<'learning_topics'> | null; groups: string[]; today: string; onClose: () => void }) {
  const first = groups[0] ?? 'Frontend'
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(topicFormSchema, blankTopic(first))
  useEffect(() => { if (visible) reset(topic ? topicToForm(topic) : blankTopic(first), topic) }, [visible, topic?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const row = topicToPayload(v, parseRevisionDates(v.revision_dates))
    if (topic) await api.saveEdit('learning_topics', edit((x) => topicToPayload(x, parseRevisionDates(x.revision_dates))), row); else await api.addRow('learning_topics', newId, row)
    return true
  })
  const chain = useFieldChain(['group', 'name', 'revisions', 'notes'])
  return (
    <Sheet visible={visible} title={topic ? `Edit ${topic.name}` : 'New topic'} onClose={onClose} {...guard} saving={pending} footer={<Button title="Save topic" onPress={save} loading={pending} />}>
      <Field label="Category" {...chain('group')} value={values.group_name} onChangeText={(t) => set('group_name', t)} error={errors.group_name} autoCapitalize="words" />
      <Field label="Topic" {...chain('name')} value={values.name} onChangeText={(t) => set('name', t)} error={errors.name} maxLength={80} />
      <Field label="Revision dates" {...chain('revisions')} value={values.revision_dates} onChangeText={(t) => set('revision_dates', t)} error={errors.revision_dates} placeholder={today} autoCapitalize="none" />
      <Field label="Notes" {...chain('notes')} value={values.notes} onChangeText={(t) => set('notes', t)} {...multiline} style={{ minHeight: 140, textAlignVertical: 'top', paddingTop: 12 }} />
    </Sheet>
  )
}

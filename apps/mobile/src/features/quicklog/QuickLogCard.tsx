import { useState } from 'react'
import { Linking, Platform, Pressable, Switch, Text, View } from 'react-native'
import {
  QUICK_INTERVALS, QUICK_TYPES, WEEKDAY_LABELS, addTime, addValue, changeType, defaultQuickLog, moveValue, newQuickLogId, quickLogsOf, quickType, removeItem, removeTime,
  removeValue, setSkip, summary, toggleDay, upsertItem, validateQuickLog, valueLabel,
} from '@lifetrack/core/quickLog'
import { waterDay } from '@lifetrack/core/nutrition'
import { fmtTimeOfDay } from '@lifetrack/utils'
import { store } from '../../data/client'
import { useAction } from '../../hooks/useAction'
import { useSettings } from '../../hooks/useSettings'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useToday } from '../../hooks/useToday'
import { useTheme } from '../../providers/ThemeProvider'
import { Chip, ChipGroup, TimeField } from '../../ui/controls'
import { Sheet } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { Button, Card, Field, Txt } from '../../ui'
import { ensureNotificationPermission, quickLogs } from './index'
import type { QuickItem } from './types'

/**
 * Notification preferences: quick-log reminders. A notification asks one question with answer buttons ("+250 ml", "+500 ml", Skip) and logs the answer
 * without opening the app. The list is saved with the account (habit_prefs.quick_logs), so the website shows and edits the same one.
 */
export function QuickLogCard() {
  const { colors } = useTheme()
  const { settings, save } = useSettings()
  const today = useToday()
  const items = quickLogsOf(settings) as QuickItem[]
  const [editing, setEditing] = useState<{ item: QuickItem; isNew: boolean } | null>(null)
  const [message, setMessage] = useState('')
  const [blocked, setBlocked] = useState(false)
  const android = Platform.OS === 'android'
  const writeList = (list: QuickItem[]) => save({ habit_prefs: { ...settings.habit_prefs, quick_logs: list } })
  const [persist, saving] = useSheetSave(editing, () => setEditing(null), async (_newId, _still, list: QuickItem[]) => { await writeList(list); return true })
  const [toggle] = useAction(async (item: QuickItem, on: boolean) => {
    setMessage('')
    if (on && android) {
      const p = await ensureNotificationPermission() // asked now, when the person switches a reminder on
      if (p !== 'granted') { setBlocked(p === 'blocked'); setMessage(p === 'blocked' ? 'Notifications are blocked for LifeTrack in your phone settings. Turn them on there, then switch this on.' : 'Permission was not given, so this reminder stays off.'); return }
    }
    setBlocked(false)
    await writeList(upsertItem(items, { ...item, on }))
  })
  const [test] = useAction(async (item: QuickItem) => {
    const healthLog = store.shown('health_logs').find((h) => h.log_date === today) ?? null
    const waterLogs = store.shown('water_logs')
    await quickLogs.sendTest(item, { user: settings, context: { waterMl: waterDay(waterLogs, healthLog, today).total, healthLog }, waterLogs })
    setMessage('A test reminder will arrive in a few seconds. Pull down the notification and tap a button.')
  }, { errorTitle: 'Could not send the test' })
  const add = (type: string) => setEditing({ item: defaultQuickLog(type, newQuickLogId(items)) as QuickItem, isNew: true })

  return (
    <Card>
      <Txt variant="heading">Quick-log reminders</Txt>
      <Txt variant="small" muted>A notification that asks a question, with buttons to answer it. Tap a button and it is logged without opening LifeTrack. You choose the question, the buttons and when it asks. They arrive on your Android phone; the website edits the same list.</Txt>
      {items.length === 0 ? <Txt variant="small" muted>Nothing yet. Add one below.</Txt> : null}
      {items.map((it) => (
        <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${it.question}`} onPress={() => setEditing({ item: it, isNew: false })} style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 16, fontWeight: '500' }}>{it.question}</Text>
            <Txt variant="small" muted>{quickType(it.type)?.label} · {summary(it)}</Txt>
          </Pressable>
          <Switch accessibilityLabel={`${it.question} on`} value={it.on} onValueChange={(v) => { toggle(it, v) }} trackColor={{ true: colors.primary }} />
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {QUICK_TYPES.map((t) => <Button key={t.value} title={`＋ ${t.label}`} variant="ghost" disabled={items.length >= 8} onPress={() => add(t.value)} />)}
      </View>
      {android ? <Txt variant="small" muted>If reminders come late or not at all, your phone may be stopping LifeTrack in the background (OPPO, Xiaomi, Vivo and OnePlus do this). In the phone settings, allow LifeTrack to run in the background and to auto-start. Also lock it in the list of recent apps, so that clearing the list does not stop it.</Txt> : null}
      {message ? <Txt variant="small">{message}</Txt> : null}
      {blocked || (android && items.some((i) => i.on)) ? <Button title="Open phone settings" variant={blocked ? 'primary' : 'ghost'} onPress={() => Linking.openSettings().catch(() => {})} /> : null}
      {editing ? (
        <Editor
          key={editing.item.id}
          initial={editing.item}
          isNew={editing.isNew}
          saving={saving}
          canTest={android && !editing.isNew}
          onClose={() => setEditing(null)}
          onSave={(item) => { persist(upsertItem(items, item)) }}
          onDelete={async () => { if (await confirm('Delete this reminder?', editing.item.question)) persist(removeItem(items, editing.item.id)) }}
          onTest={(item) => { test(item) }}
        />
      ) : null}
    </Card>
  )
}

function Editor({ initial, isNew, saving, canTest, onClose, onSave, onDelete, onTest }: { initial: QuickItem; isNew: boolean; saving: boolean; canTest: boolean; onClose: () => void; onSave: (i: QuickItem) => void; onDelete: () => void; onTest: (i: QuickItem) => void }) {
  const { colors } = useTheme()
  const [item, setItem] = useState<QuickItem>(initial)
  const [custom, setCustom] = useState('')
  const [newTime, setNewTime] = useState('12:00') // the picker reports the hour and the minute one after the other, so a time is added with its own button
  const t = quickType(item.type)!
  const errors = validateQuickLog(item)
  const problems = Object.values(errors)
  const left = t.suggested.filter((v: number) => !item.values.includes(v))
  const set = (patch: Partial<QuickItem>) => setItem({ ...item, ...patch })
  const setSchedule = (patch: Partial<QuickItem['schedule']>) => setItem({ ...item, schedule: { ...item.schedule, ...patch } })
  const small = { minWidth: 40, minHeight: 40, alignItems: 'center' as const, justifyContent: 'center' as const }
  return (
    <Sheet visible title={isNew ? 'New quick-log reminder' : 'Edit reminder'} onClose={onClose}
      footer={<View style={{ gap: 8 }}>
        <Button title="Save" loading={saving} disabled={problems.length > 0} onPress={() => onSave(item)} />
        {canTest ? <Button title="Send a test reminder" variant="ghost" onPress={() => onTest(item)} /> : null}
        {!isNew ? <Button title="Delete" variant="danger" onPress={onDelete} /> : null}
      </View>}>
      {isNew ? <ChipGroup label="What it logs" value={item.type} options={QUICK_TYPES.map((x) => ({ value: x.value, label: x.label }))} onChange={(v) => setItem(changeType(item, v))} /> : null}
      <Field label="Question" value={item.question} onChangeText={(question) => set({ question })} maxLength={80} error={errors.question} />

      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.foreground, fontWeight: '500' }}>Buttons</Text>
        {t.value === 'water' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1 }}><Txt variant="small" muted>Use the amounts I log most (from my last 30 days)</Txt></View>
            <Switch accessibilityLabel="Use my usual amounts" value={item.auto} onValueChange={(auto) => set({ auto })} trackColor={{ true: colors.primary }} />
          </View>
        ) : null}
        {!(t.value === 'water' && item.auto) ? (<>
          {item.values.map((v: number, i: number) => (
            <View key={v} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={{ flex: 1, color: colors.foreground, fontSize: 16 }}>{valueLabel(item.type, v)}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Move ${valueLabel(item.type, v)} earlier`} disabled={i === 0} onPress={() => setItem(moveValue(item, i, -1))} style={[small, { opacity: i === 0 ? 0.3 : 1 }]}><Text style={{ color: colors.foreground }}>▲</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Move ${valueLabel(item.type, v)} later`} disabled={i === item.values.length - 1} onPress={() => setItem(moveValue(item, i, 1))} style={[small, { opacity: i === item.values.length - 1 ? 0.3 : 1 }]}><Text style={{ color: colors.foreground }}>▼</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${valueLabel(item.type, v)}`} onPress={() => setItem(removeValue(item, i))} style={small}><Text style={{ color: colors.danger }}>✕</Text></Pressable>
            </View>
          ))}
          {left.length && item.values.length < (item.skip === false ? 3 : 2) ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{left.map((v: number) => <Chip key={v} label={`＋ ${valueLabel(item.type, v)}`} onPress={() => setItem(addValue(item, v))} />)}</View>
          ) : null}
          {t.value !== 'mood' ? (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
              <View style={{ flex: 1 }}><Field label={`Another value${t.unit ? ` (${t.unit})` : ''}`} value={custom} onChangeText={setCustom} keyboardType="decimal-pad" maxLength={6} /></View>
              <Button title="Add" variant="ghost" disabled={!custom} onPress={() => { const next = addValue(item, custom.replace(',', '.')); if (next !== item) { setItem(next); setCustom('') } }} />
            </View>
          ) : null}
        </>) : null}
        {errors.values ? <Text style={{ color: colors.danger, fontSize: 13 }}>{errors.values}</Text> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}><Txt variant="small" muted>Show a Skip button (without it a third button fits)</Txt></View>
          <Switch accessibilityLabel="Show a Skip button" value={item.skip} onValueChange={(skip) => setItem(setSkip(item, skip))} trackColor={{ true: colors.primary }} />
        </View>
      </View>

      <ChipGroup label="When" value={item.schedule.mode} options={[{ value: 'every', label: 'Every so often' }, { value: 'times', label: 'At set times' }]} onChange={(mode) => setSchedule({ mode })} />
      {item.schedule.mode === 'every' ? (<>
        <ChipGroup label="Every (minutes)" value={String(item.schedule.every)} options={QUICK_INTERVALS.map((m: number) => ({ value: String(m), label: String(m) }))} onChange={(v) => setSchedule({ every: Number(v) })} />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TimeField label="From" value={item.schedule.from} onChange={(from) => setSchedule({ from })} error={errors.from} />
          <TimeField label="Until" value={item.schedule.to} onChange={(to) => setSchedule({ to })} error={errors.to} />
        </View>
      </>) : (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {item.schedule.times.map((time: string) => <Chip key={time} label={`${fmtTimeOfDay(time)} ✕`} selected onPress={() => setItem(removeTime(item, time))} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <TimeField label="Add a time" value={newTime} onChange={setNewTime} />
            <Button title="Add time" variant="ghost" onPress={() => setItem(addTime(item, newTime))} />
          </View>
          {errors.times ? <Text style={{ color: colors.danger, fontSize: 13 }}>{errors.times}</Text> : null}
        </View>
      )}
      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.foreground, fontWeight: '500' }}>Days</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {WEEKDAY_LABELS.map((label: string, d: number) => <Chip key={label} label={label} selected={item.days.includes(d)} onPress={() => setItem(toggleDay(item, d))} />)}
        </View>
      </View>
      <Txt variant="small" muted>It stays quiet in your quiet hours, and once today’s answer is in (water: when the daily goal is reached).</Txt>
    </Sheet>
  )
}

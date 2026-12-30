import { useEffect } from 'react'
import { Text, View } from 'react-native'
import { MUSCLE_GROUPS } from '@lifetrack/constants/defaults'
import { exercisesFromSets, routineToExercises, workoutRows } from '@lifetrack/core/fitness'
import { joinSuperset, restOnSave, restOnTick, splitSuperset, withSupersets } from '@lifetrack/core/workoutSets'
import { blankExercise, blankMeasurement, blankRoutine, blankWorkout, exerciseFormSchema, measurementFormSchema, measurementFormToPayloads, routineFormSchema, workoutFormSchema, workoutFormToPayload, workoutToForm } from '@lifetrack/schemas'
import { api, store } from '../../data/client'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { ChipGroup, DateField, SelectField } from '../../ui/controls'
import { ExercisePickerField } from './ExercisePickerField'
import { RestLength, WorkoutFooter } from './RestTimer'
import { SupersetBlocks, SupersetButton } from './Superset'
import { restTimer } from './useRestTimer'
import { WorkoutSets } from './WorkoutSets'
import { Button, Field } from '../../ui'
import type { RowOf } from '../../data/rows'
import type { DraftExercise } from '../../lib/coreTypes'
import type { z } from 'zod'

const multiline = { multiline: true, numberOfLines: 2, style: { minHeight: 64, textAlignVertical: 'top' as const, paddingTop: 12 } }

export function ExerciseForm({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { values, errors, set, reset, validate } = useZodForm(exerciseFormSchema, blankExercise())
  useEffect(() => { if (visible) reset(blankExercise()) }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => { const v = validate(); if (!v) return; await api.addRow('exercises', newId, v); return true })
  return (
    <Sheet visible={visible} title="New exercise" onClose={onClose} footer={<Button title="Add exercise" onPress={save} loading={pending} />}>
      <Field label="Name" value={values.name} onChangeText={(t) => set('name', t)} error={errors.name} autoFocus maxLength={80} />
      <ChipGroup label="Muscle group" value={values.muscle_group} options={(MUSCLE_GROUPS as string[]).map((g) => ({ value: g, label: g }))} onChange={(v) => set('muscle_group', v)} />
      <Field label="Equipment" value={values.equipment} onChangeText={(t) => set('equipment', t)} placeholder="Barbell, cable…" maxLength={60} />
    </Sheet>
  )
}

type RoutineExercise = z.input<typeof routineFormSchema>['exercises'][number]
const routineRow = (v: z.output<typeof routineFormSchema>) => ({ ...v, exercises: withSupersets(v.exercises) })

export function RoutineForm({ visible, routine, library, onClose }: { visible: boolean; routine: RowOf<'routines'> | null; library: RowOf<'exercises'>[]; onClose: () => void }) {
  const { colors } = useTheme()
  const { values, errors, set, reset, validate, edit: filled } = useZodForm(routineFormSchema, blankRoutine())
  useEffect(() => { if (visible) reset(routine ? { name: routine.name, notes: routine.notes ?? '', exercises: routine.exercises as RoutineExercise[] } : blankRoutine(), routine) }, [visible, routine?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    if (routine) await api.saveEdit('routines', filled(routineRow), routineRow(v)); else await api.addRow('routines', newId, routineRow(v))
    return true
  })
  const rows = values.exercises
  const setRows = (next: typeof rows) => set('exercises', next)
  const edit = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  return (
    <Sheet visible={visible} title={routine ? 'Edit routine' : 'New routine'} onClose={onClose} footer={<Button title={routine ? 'Save changes' : 'Create routine'} onPress={save} loading={pending} />}>
      <Field label="Name" value={values.name} onChangeText={(t) => set('name', t)} error={errors.name} placeholder="e.g. Push day, Full body A" autoFocus={!routine} maxLength={80} />
      <Text style={{ color: colors.foreground, fontWeight: '500' }}>Exercises</Text>
      <SupersetBlocks exercises={rows} onSplit={(i) => setRows(splitSuperset(rows, i))}>{(r, i, superset) => (
        <View key={i} testID="exercise" style={{ gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10 }}>
          <ExercisePickerField label={`Exercise ${i + 1} (from library)`} library={library} onChange={(v) => edit(i, { name: v })} />
          <Field label="Name" value={r.name} onChangeText={(t) => edit(i, { name: t })} maxLength={80} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="Sets" value={String(r.sets ?? '')} onChangeText={(t) => edit(i, { sets: t })} keyboardType="number-pad" maxLength={2} /></View>
            <View style={{ flex: 1 }}><Field label="Reps" value={String(r.reps ?? '')} onChangeText={(t) => edit(i, { reps: t })} keyboardType="number-pad" maxLength={4} /></View>
            <View style={{ flex: 1 }}><Field label="kg" value={String(r.weight_kg ?? '')} onChangeText={(t) => edit(i, { weight_kg: t })} keyboardType="decimal-pad" maxLength={6} /></View>
          </View>
          {superset ? null : <SupersetButton exercises={rows} index={i} onJoin={(a, b) => setRows(joinSuperset(rows, a, b))} />}
          <Button title="Remove exercise" variant="ghost" disabled={rows.length === 1} onPress={() => setRows(rows.filter((_, k) => k !== i))} />
        </View>
      )}</SupersetBlocks>
      {errors.exercises ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{errors.exercises}</Text> : null}
      <Button title="＋ Add exercise" variant="ghost" onPress={() => setRows([...rows, { name: '', sets: 3, reps: 10, weight_kg: 0 }])} />
      <Field label="Notes" value={values.notes} onChangeText={(t) => set('notes', t)} {...multiline} />
    </Sheet>
  )
}

export function WorkoutForm({ visible, workout, sets, routines, library, date, routineId, onClose }: { visible: boolean; workout: RowOf<'workouts'> | null; sets: RowOf<'exercise_logs'>[]; routines: RowOf<'routines'>[]; library: RowOf<'exercises'>[]; date: string; routineId: string | null; onClose: () => void }) {
  const { colors } = useTheme()
  const { values, errors, set, reset, validate } = useZodForm(workoutFormSchema, blankWorkout(date))
  // Not again when the day changes while it is open: that would clear every set that has been logged.
  useEffect(() => {
    if (!visible) return
    if (workout) { reset(workoutToForm(workout, exercisesFromSets(sets))); return }
    const r = routineId ? routines.find((x) => x.id === routineId) : null
    reset(r ? { ...blankWorkout(date), routine_id: r.id, name: r.name, exercises: routineToExercises(r) } : blankWorkout(date))
  }, [visible, workout?.id, routineId]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    // A cardio workout hides the exercise rows: they are neither checked nor saved (a routine's sets would otherwise be logged unseen).
    const v = validate(values.kind === 'cardio' ? { ...values, exercises: [] } : undefined)
    if (!v) return
    await api.saveWorkout(workoutFormToPayload(v), workoutRows(v.exercises, library), workout, newId)
    if (!workout) restOnSave(restTimer, ex)
    return true
  })
  const ex: DraftExercise[] = values.exercises
  const setEx = (next: DraftExercise[]) => set('exercises', next)
  const editEx = (i: number, patch: Partial<DraftExercise>) => setEx(ex.map((e, k) => (k === i ? { ...e, ...patch } : e)))
  const tick = (i: number, k: number) => {
    const done = !ex[i].sets[k].done
    const next = ex.map((e, q) => (q === i ? { ...e, sets: e.sets.map((s, r) => (r === k ? { ...s, done } : s)) } : e))
    setEx(next)
    if (done) restOnTick(restTimer, next, i, k)
  }
  const pick = (id: string) => {
    const r = routines.find((x) => x.id === id)
    set('routine_id', id)
    if (r) { set('name', r.name); setEx(routineToExercises(r)) }
  }
  const kind = values.kind
  return (
    <Sheet visible={visible} title={workout ? 'Edit workout' : 'Log workout'} onClose={onClose} footer={<WorkoutFooter title={workout ? 'Save changes' : 'Log workout'} onSave={save} saving={pending} canRest={kind !== 'cardio'} />}>
      <DateField label="Date" value={values.workout_date} onChange={(v) => set('workout_date', v)} error={errors.workout_date} />
      <SelectField label="Routine (optional)" value={values.routine_id} onChange={pick} options={[{ value: '', label: 'Freestyle' }, ...routines.filter((r) => !r.archived_at).map((r) => ({ value: r.id, label: r.name }))]} />
      <Field label="Name" value={values.name} onChangeText={(t) => set('name', t)} error={errors.name} maxLength={80} />
      <ChipGroup label="Type" value={values.kind} options={[{ value: 'strength', label: 'Strength' }, { value: 'cardio', label: 'Cardio' }, { value: 'mixed', label: 'Mixed' }, { value: 'other', label: 'Other' }]} onChange={(v) => set('kind', v)} />
      <Field label="Duration (min)" value={String(values.duration_minutes ?? '')} onChangeText={(t) => set('duration_minutes', t)} error={errors.duration_minutes} keyboardType="number-pad" maxLength={4} />
      {kind === 'cardio' || kind === 'mixed' ? (<>
        <Field label="Cardio minutes" value={String(values.cardio_minutes ?? '')} onChangeText={(t) => set('cardio_minutes', t)} error={errors.cardio_minutes} keyboardType="number-pad" maxLength={4} />
        <Field label="Distance (km)" value={String(values.cardio_distance_km ?? '')} onChangeText={(t) => set('cardio_distance_km', t)} error={errors.cardio_distance_km} keyboardType="decimal-pad" maxLength={6} />
      </>) : null}
      {kind !== 'cardio' ? (<>
        <RestLength />
        <SupersetBlocks exercises={ex} onSplit={(i) => setEx(splitSuperset(ex, i))}>{(e, i, superset) => (
          <View key={i} testID="exercise" style={{ gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10 }}>
            <ExercisePickerField label={`Exercise ${i + 1} (from library)`} library={library} onChange={(v) => editEx(i, { name: v })} />
            <Field label="Name" value={e.name} onChangeText={(t) => editEx(i, { name: t })} maxLength={80} />
            <WorkoutSets sets={e.sets} onChange={(next) => editEx(i, { sets: next })} onTick={workout ? undefined : (k) => tick(i, k)} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><Button title="＋ Set" variant="ghost" onPress={() => { const last = e.sets.at(-1); editEx(i, { sets: [...e.sets, { reps: last?.reps ?? 10, weight: last?.weight ?? 0 }] }) }} /></View>
              <View style={{ flex: 1 }}><Button title="Remove" variant="ghost" onPress={() => setEx(ex.filter((_, q) => q !== i))} /></View>
            </View>
            {superset ? null : <SupersetButton exercises={ex} index={i} onJoin={(a, b) => setEx(joinSuperset(ex, a, b))} />}
          </View>
        )}</SupersetBlocks>
        {errors.exercises ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{errors.exercises}</Text> : null}
        <Button title="＋ Add exercise" variant="ghost" onPress={() => setEx([...ex, { name: '', sets: [{ reps: 10, weight: 0 }] }])} />
      </>) : null}
      <Field label="Notes" value={values.notes} onChangeText={(t) => set('notes', t)} {...multiline} />
    </Sheet>
  )
}

export function MeasurementForm({ visible, today, onClose }: { visible: boolean; today: string; onClose: () => void }) {
  const { values, errors, set, reset, validate } = useZodForm(measurementFormSchema, blankMeasurement(today))
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(blankMeasurement(today)) }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async () => {
    const v = validate()
    if (!v) return
    const { body, weight, date } = measurementFormToPayloads(v)
    if (body) await store.upsert('body_measurements', body, { onConflict: 'user_id,measured_on' })
    if (weight != null) await api.saveHealth(date, { weight_kg: weight })
    return true
  })
  const num = (k: 'weight_kg' | 'chest_cm' | 'waist_cm' | 'hips_cm' | 'arm_cm' | 'thigh_cm' | 'body_fat_pct', label: string) =>
    <Field label={label} value={String(values[k] ?? '')} onChangeText={(t) => set(k, t)} error={errors[k]} keyboardType="decimal-pad" maxLength={6} />
  return (
    <Sheet visible={visible} title="Log body metrics" onClose={onClose} footer={<Button title="Save" onPress={save} loading={pending} />}>
      <DateField label="Date" value={values.measured_on} onChange={(v) => set('measured_on', v)} error={errors.measured_on} />
      {num('weight_kg', 'Weight (kg)')}{num('chest_cm', 'Chest (cm)')}{num('waist_cm', 'Waist (cm)')}{num('hips_cm', 'Hips (cm)')}{num('arm_cm', 'Arm (cm)')}{num('thigh_cm', 'Thigh (cm)')}{num('body_fat_pct', 'Body fat (%)')}
    </Sheet>
  )
}

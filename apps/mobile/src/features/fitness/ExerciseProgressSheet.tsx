import { useEffect, useMemo, useState } from 'react'
import { LineChart } from '../../ui/charts'
import { Segmented, SelectField } from '../../ui/controls'
import { Sheet } from '../../ui/Sheet'
import { Txt } from '../../ui'
import { firstMetric, progressView, PROGRESS_METRICS, type ProgressMetric } from './exerciseProgressView'
import type { RowOf } from '../../data/rows'
import type { PersonalRecord } from '../../lib/coreTypes'

/** How one exercise has moved over its training days. `records` lists every exercise with a counted set; `exercise` is the one to open on. */
export function ExerciseProgressSheet({ visible, exercise, records, logs, workouts, onClose }: { visible: boolean; exercise: string; records: PersonalRecord[]; logs: RowOf<'exercise_logs'>[]; workouts: RowOf<'workouts'>[]; onClose: () => void }) {
  const [name, setName] = useState(exercise)
  const [metric, setMetric] = useState<ProgressMetric>('weight')
  useEffect(() => {
    if (visible) { setName(exercise); setMetric(firstMetric(records.find((r) => r.name === exercise))) }
  }, [visible, exercise]) // eslint-disable-line react-hooks/exhaustive-deps -- on opening only, so the chosen measure stays
  const view = useMemo(() => (visible ? progressView(logs, workouts, name, metric) : null), [visible, logs, workouts, name, metric])
  return (
    <Sheet visible={visible} title="Exercise progress" onClose={onClose}>
      <SelectField label="Exercise" value={name} onChange={setName} options={records.map((r) => ({ value: r.name, label: r.name }))} />
      <Segmented value={metric} onChange={setMetric} options={PROGRESS_METRICS} />
      {view ? (view.emptyText ? <Txt muted>{view.emptyText}</Txt> : <LineChart data={view.points} height={200} unit={` ${view.unit}`} summary={view.summary} />) : null}
      {view?.note ? <Txt variant="small" muted>{view.note}</Txt> : null}
    </Sheet>
  )
}

import { useEffect, useState } from 'react'
import { Bar, BarChart, ReferenceLine } from 'recharts'
import { Pencil, Trash2 } from 'lucide-react'
import { waterByHour, waterHistory } from '@lifetrack/core/healthWellness'
import { addDays } from '@lifetrack/utils'
import { Chart, C, tooltip, xAxis, yAxis, seriesSummary, G } from '@/components/shared/charts'
import { useConfirm } from '@/components/shared/Confirm'
import { DateNav } from '@/components/shared/DateNav'
import { FormDialog } from '@/components/shared/FormDialog'
import { DataGate } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { LockedCard } from '@/features/security/ModuleUnlock'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useAction } from '@/hooks/useAction'
import { useTables } from '@/hooks/store'
import { editWaterLog, removeWaterLog } from '@/services/api'
import { fmtDay, fmtMl, fmtTimeOfDay } from '@/lib/dates'
import { Facts } from './common'

function EditDrink({ entry, onClose }) {
  const [form, setForm] = useState({ ml: '', time: '' })
  const [problem, setProblem] = useState('')
  useEffect(() => {
    if (entry) setForm({ ml: String(entry.amount_ml), time: entry.log_time?.slice(0, 5) ?? '' })
    setProblem('')
  }, [entry])
  const [submit, saving] = useAction(
    async (ml, time) => {
      await editWaterLog(entry, ml, time)
      onClose()
    },
    { success: 'Water entry updated' },
  )
  return (
    <FormDialog
      open={!!entry}
      onOpenChange={(open) => !open && onClose()}
      title="Edit water entry"
      pending={saving}
      onSubmit={(e) => {
        e.preventDefault()
        const ml = Number(form.ml)
        if (!Number.isInteger(ml) || ml < 1 || ml > 5000) return setProblem('Enter a whole number from 1 to 5000.')
        submit(ml, form.time || null)
      }}
    >
      <Field label="Amount (ml)" error={problem}>
        <Input type="number" inputMode="numeric" value={form.ml} onChange={(e) => setForm((f) => ({ ...f, ml: e.target.value }))} />
      </Field>
      <Field label="Time">
        <Input type="time" value={form.time} onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))} />
      </Field>
    </FormDialog>
  )
}

function Drinks({ logs, today }) {
  const { data, loading, error, refetch } = useTables('water_logs')
  const confirm = useConfirm()
  const [date, setDate] = useState(null)
  const day = date ?? today
  const [editing, setEditing] = useState(null)
  const [remove] = useAction((entry) => removeWaterLog(entry), { success: 'Entry deleted' })
  const entries = data.water_logs
    .filter((w) => w.log_date === day)
    .sort((a, b) => String(b.log_time ?? '').localeCompare(String(a.log_time ?? '')))
  const total = logs.find((h) => h.log_date === day)?.water_ml ?? 0
  const other = Math.max(0, total - entries.reduce((a, w) => a + w.amount_ml, 0))
  const hours = waterByHour(data.water_logs, { from: addDays(today, -29), to: today })
  return (
    <DataGate loading={loading} error={error} onRetry={refetch}>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card data-testid="water-entries">
          <CardHeader>
            <CardTitle>Drinks · {fmtMl(total)}</CardTitle>
            <DateNav date={day} onChange={setDate} today={today} />
          </CardHeader>
          <CardContent className="p-0 pt-2">
            {entries.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">No separate drinks on this day.</p>}
            <ul className="divide-y divide-border/70">
              {entries.map((w) => {
                const name = `${fmtMl(w.amount_ml)} at ${fmtTimeOfDay(w.log_time) || 'no time'}`
                return (
                  <li key={w.id} className="flex items-center justify-between gap-2 px-4 py-2 text-sm md:px-5">
                    <span className="tabular-nums text-muted-foreground">{fmtTimeOfDay(w.log_time) || '—'}</span>
                    <span className="flex-1 tabular-nums">{fmtMl(w.amount_ml)}</span>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit ${name}`} onClick={() => setEditing(w)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${name}`}
                      onClick={async () => {
                        if (await confirm({ title: 'Delete this water entry?', description: `${fmtMl(w.amount_ml)} comes off the day.` }))
                          remove(w)
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                )
              })}
            </ul>
            {other > 0 && <p className="px-5 py-3 text-xs text-muted-foreground">+ {fmtMl(other)} typed into the daily log.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>When you drink (30 days)</CardTitle>
          </CardHeader>
          <CardContent>
            <Chart
              height={200}
              empty={hours.every((h) => !h.ml)}
              emptyText="Add drinks to see the time of day you have them."
              summary={seriesSummary(
                'Water by hour',
                hours.filter((h) => h.ml),
                'ml',
                ' ml',
              )}
            >
              <BarChart data={hours}>
                {xAxis({ dataKey: 'label', minTickGap: 12 })}
                {yAxis()}
                {tooltip({ formatter: (v) => [fmtMl(v), 'Water'] })}
                <Bar dataKey="ml" fill={G.mod} radius={[4, 4, 0, 0]} />
              </BarChart>
            </Chart>
          </CardContent>
        </Card>
      </div>
      <EditDrink entry={editing} onClose={() => setEditing(null)} />
    </DataGate>
  )
}

/** Daily totals and goal history (Health data), then the separate drinks (Nutrition data, so its lock applies). */
export function WaterTab({ logs, today, goalMl }) {
  const locks = useModuleLocks()
  const history = waterHistory(logs, { goalMl, today, days: 30 })
  const chart = [...history.rows].reverse().map((r) => ({ label: fmtDay(r.date, 'd MMM'), ml: r.ml }))
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Last 30 days</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Facts
            items={[
              ['Average on logged days', history.average == null ? null : fmtMl(history.average)],
              ['Days logged', history.rows.length],
              ['Goal met', history.met == null || !history.rows.length ? null : `${history.met} of ${history.rows.length} days`],
              ['Daily goal', goalMl > 0 ? fmtMl(goalMl) : null],
            ]}
          />
          <Chart height={170} empty={!chart.length} emptyText="No water logged yet." summary={seriesSummary('Water', chart, 'ml', ' ml')}>
            <BarChart data={chart}>
              {xAxis({ dataKey: 'label', minTickGap: 16 })}
              {yAxis()}
              {tooltip({ formatter: (v) => [fmtMl(v), 'Water'] })}
              {goalMl > 0 && <ReferenceLine y={goalMl} stroke={C.success} strokeDasharray="4 4" />}
              <Bar dataKey="ml" fill={G.mod} radius={[4, 4, 0, 0]} />
            </BarChart>
          </Chart>
        </CardContent>
      </Card>
      {locks.isLocked('nutrition') ? <LockedCard module="nutrition" /> : <Drinks logs={logs} today={today} />}
    </div>
  )
}

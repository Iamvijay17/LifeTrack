import { useEffect, useState } from 'react'
import { Moon, Pencil, Plus, Trash2 } from 'lucide-react'
import { Line, LineChart } from 'recharts'
import { DEBT_NOTE, SESSION_KINDS, sessionLabel, sleepDebt, validateSession } from '@lifetrack/core/healthWellness'
import { sleepMinutes } from '@lifetrack/utils'
import { Chart, C, grid, tooltip, xAxis, yAxis, seriesSummary } from '@/components/shared/charts'
import { FormDialog } from '@/components/shared/FormDialog'
import { DataGate } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { useTables } from '@/hooks/store'
import { sleepEdit } from '@lifetrack/core/formChanges'
import { saveEdit, saveRow } from '@/services/api'
import { fmtDay, fmtDuration, fmtTimeOfDay } from '@/lib/dates'
import { Facts } from './common'

const blank = (today) => ({ log_date: today, kind: 'nap', start_time: '', end_time: '', notes: '' })

function SessionDialog({ editing, onClose, today, logs, sessions }) {
  const [form, setForm] = useState(() => blank(today))
  const [problem, setProblem] = useState('')
  useEffect(() => {
    if (!editing) return
    setForm(editing.id ? { ...editing, start_time: editing.start_time.slice(0, 5), end_time: editing.end_time.slice(0, 5) } : blank(today))
    setProblem('')
    // Only opening it fills the form: midnight passing must not clear what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])
  const [submit, saving] = useAction(
    async (row) => {
      await (editing.id ? saveEdit('sleep_sessions', sleepEdit(editing), row) : saveRow('sleep_sessions', null, row))
      onClose()
    },
    { success: 'Sleep saved' },
  )
  const field = (key) => ({ value: form[key], onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })) })
  const length = sleepMinutes(form.start_time, form.end_time)
  return (
    <FormDialog
      open={!!editing}
      onOpenChange={(open) => !open && onClose()}
      title={editing?.id ? 'Edit sleep' : 'Add a nap or other sleep'}
      description="The night’s main sleep stays in the daily log. Use the date this sleep ended."
      pending={saving}
      onSubmit={(e) => {
        e.preventDefault()
        try {
          setProblem('')
          submit(validateSession(form, { logs, sessions, id: editing.id }))
        } catch (err) {
          setProblem(err.message)
        }
      }}
    >
      <Field label="Date">
        <Input type="date" max={today} {...field('log_date')} />
      </Field>
      <Field label="Type">
        <Select {...field('kind')}>
          {SESSION_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Fell asleep">
          <Input type="time" {...field('start_time')} />
        </Field>
        <Field label="Woke up">
          <Input type="time" {...field('end_time')} />
        </Field>
      </div>
      {length != null && <p className="text-sm">Duration: {fmtDuration(length)}</p>}
      <Field label="Notes">
        <Input maxLength={500} {...field('notes')} />
      </Field>
      {problem && (
        <p role="alert" className="text-xs text-danger">
          {problem}
        </p>
      )}
    </FormDialog>
  )
}

/** Sleep debt (an estimate) and every sleep besides the night's main one. */
export function SleepTab({ logs, today, goalMinutes }) {
  const { data, loading, error, refetch } = useTables('sleep_sessions')
  const sessions = data.sleep_sessions
  const [editing, setEditing] = useState(null)
  const remove = useConfirmedDelete('sleep_sessions', 'Sleep deleted')
  const debt = sleepDebt(logs, sessions, { goalMinutes, today })
  const duration = (m) => (m == null ? null : m === 0 ? 'None' : fmtDuration(m))
  const rows = [...sessions].sort((a, b) => `${b.log_date}${b.start_time}`.localeCompare(`${a.log_date}${a.start_time}`)).slice(0, 30)
  return (
    <DataGate loading={loading} error={error} onRetry={refetch}>
      <div className="space-y-4">
        <Card data-testid="sleep-debt">
          <CardHeader>
            <CardTitle>Sleep debt (estimate)</CardTitle>
            <span className="text-xs text-muted-foreground">goal {fmtDuration(goalMinutes)}</span>
          </CardHeader>
          <CardContent className="space-y-3">
            <Facts
              items={[
                ['Short today', duration(debt.today)],
                [`Short over 7 days (${debt.weekNights} logged)`, duration(debt.week)],
                ['Running debt, 14 days', duration(debt.balance)],
                ['Goal met', debt.nights ? `${debt.metGoal} of ${debt.nights} days` : null],
              ]}
            />
            <Chart
              height={150}
              empty={debt.nights < 2}
              emptyText="Log two or more nights to see how the debt moves."
              summary={seriesSummary('Running sleep debt in minutes', debt.rows, 'balance', ' min')}
            >
              <LineChart data={debt.rows}>
                {grid()}
                {xAxis({ dataKey: 'label', minTickGap: 16 })}
                {yAxis()}
                {tooltip({ formatter: (v) => [fmtDuration(v), 'Debt'] })}
                <Line type="monotone" dataKey="balance" stroke={C.mod} strokeWidth={2.5} dot={{ r: 2.5 }} connectNulls />
              </LineChart>
            </Chart>
            <p className="text-xs text-muted-foreground">{DEBT_NOTE}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Naps and other sleep</CardTitle>
            <Button size="sm" variant="outline" onClick={() => setEditing({})}>
              <Plus className="h-4 w-4" />
              Add sleep
            </Button>
          </CardHeader>
          <CardContent className="p-0 pt-2">
            {rows.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                <Moon className="mx-auto mb-2 h-5 w-5" aria-hidden />
                No naps logged. Add one when you sleep outside the night.
              </p>
            ) : (
              <ul className="divide-y divide-border/70">
                {rows.map((s) => {
                  const name = `${sessionLabel(s.kind)} on ${fmtDay(s.log_date, 'd MMM')}`
                  return (
                    <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm md:px-5">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {fmtDay(s.log_date, 'EEE, d MMM')} · {sessionLabel(s.kind)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {fmtTimeOfDay(s.start_time)}–{fmtTimeOfDay(s.end_time)} · {fmtDuration(s.duration_minutes)}
                          {s.notes ? ` · ${s.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0">
                        <Button variant="ghost" size="icon-sm" aria-label={`Edit ${name}`} onClick={() => setEditing(s)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Delete ${name}`}
                          onClick={() => remove(s.id, { title: `Delete the ${name.toLowerCase()}?` })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <SessionDialog editing={editing} onClose={() => setEditing(null)} today={today} logs={logs} sessions={sessions} />
    </DataGate>
  )
}

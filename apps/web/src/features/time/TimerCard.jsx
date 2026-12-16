import { useEffect, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { categoryOf, entryKey } from '@lifetrack/core/timeAudit'
import { elapsedClock } from './format'

/** The one timer. Running: what it is, how long, and Stop. Not running: pick a category (and a note) and Start. */
export function TimerCard({ running, index, options, onStart, onStop, pending }) {
  const [pick, setPick] = useState('work')
  const [note, setNote] = useState('')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return undefined
    const id = setInterval(() => setNow(Date.now()), 1000)
    setNow(Date.now())
    return () => clearInterval(id)
  }, [running])
  const def = running ? categoryOf(index, entryKey(running)) : null
  return (
    <Card className="p-4" data-testid="time-timer">
      {running ? (
        <div className="flex flex-wrap items-center gap-4">
          <span aria-hidden className="h-3 w-3 animate-pulse rounded-full" style={{ background: def.color }} />
          <div className="min-w-0">
            <div className="text-sm font-medium">
              {def.label} <span className="text-muted-foreground">is running</span>
            </div>
            {running.note && <div className="truncate text-xs text-muted-foreground">{running.note}</div>}
          </div>
          <div className="lt-stat-value text-2xl tabular-nums" role="timer" aria-label="Time on this timer">
            {elapsedClock(now - Date.parse(running.start_at))}
          </div>
          <Button className="ml-auto" variant="destructive" onClick={() => onStop(running)} loading={pending}>
            <Square className="h-4 w-4" /> Stop
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            onStart({ value: pick, note })
          }}
        >
          <label className="min-w-[10rem] space-y-1.5 text-[13px] font-medium">
            <span className="block">Start a timer for</span>
            <Select aria-label="Timer category" value={pick} onChange={(e) => setPick(e.target.value)}>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="min-w-[10rem] flex-1 space-y-1.5 text-[13px] font-medium">
            <span className="block">Note (optional)</span>
            <Input
              aria-label="Timer note"
              value={note}
              maxLength={500}
              placeholder="What are you doing?"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button type="submit" loading={pending}>
            <Play className="h-4 w-4" /> Start
          </Button>
        </form>
      )}
    </Card>
  )
}

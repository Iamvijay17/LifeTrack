import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/misc'
import { Button } from '@/components/ui/button'
import { fmtClock } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { clockAt, mins, segmentRange } from './format'

const HOURS = [0, 6, 12, 18, 24]

/**
 * The 24 hours of one local day as a bar. Logged blocks are drawn in their category colour; time nobody logged is hatched and outlined,
 * so it can never be mistaken for a block, and the rest of today is left blank. `day` is a daySummary().
 */
export function Timeline({ day, tz, isToday, byId, onEdit }) {
  const total = day.dayMinutes
  const pos = (m) => `${(m / total) * 100}%`
  return (
    <div>
      <div
        role="group"
        aria-label={`24-hour timeline for ${day.date}. Colour blocks are logged time; hatched gaps are not logged.`}
        className="relative h-14 overflow-hidden rounded-xl border border-border bg-muted/30"
        data-testid="time-timeline"
      >
        {day.segments.map((s, i) => {
          const style = { left: pos(s.startMin), width: pos(s.minutes) }
          if (s.kind === 'untracked')
            return (
              <div
                key={i}
                aria-hidden
                data-kind="untracked"
                className="lt-time-gap absolute inset-y-0 border-x border-dashed border-border"
                style={style}
              />
            )
          if (s.kind === 'upcoming')
            return <div key={i} aria-hidden data-kind="upcoming" className="absolute inset-y-0 bg-transparent" style={style} />
          const entry = byId.get(s.id)
          return (
            <button
              key={`${s.id}-${i}`}
              type="button"
              data-kind="entry"
              onClick={() => entry && onEdit(entry)}
              title={`${s.label} · ${clockAt(day.date, s.startMin, tz)}–${s.running ? 'now' : clockAt(day.date, s.endMin, tz)} · ${mins(s.minutes)}`}
              aria-label={`${s.label}, ${clockAt(day.date, s.startMin, tz)} to ${s.running ? 'now' : clockAt(day.date, s.endMin, tz)}, ${mins(s.minutes)}. Edit`}
              className={cn(
                'absolute inset-y-1 min-w-[3px] rounded-md ring-1 ring-inset ring-black/10 transition-[filter] hover:brightness-110 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1',
                s.running && 'animate-pulse',
              )}
              style={{ ...style, background: s.color }}
            />
          )
        })}
        {isToday && day.elapsed > 0 && day.elapsed < total && (
          <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-foreground/70" style={{ left: pos(day.elapsed) }} />
        )}
      </div>
      <div aria-hidden className="relative mt-1.5 h-4 text-[11px] text-muted-foreground tabular-nums">
        {HOURS.map((h) => (
          <span
            key={h}
            className={cn(
              'absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full',
              h % 12 !== 0 && 'hidden sm:block', // three times fit across a phone, five do not
            )}
            style={{ left: `${(h / 24) * 100}%` }}
          >
            {fmtClock(h * 60)}
          </span>
        ))}
      </div>
    </div>
  )
}

/** The day as a list: every block, and between them the gaps that were not logged, each with a button to log it. */
export function DayList({ day, tz, byId, onEdit, onDelete, onLog }) {
  const rows = day.segments.filter((s) => s.kind !== 'upcoming')
  if (!rows.length) return null
  return (
    <ul className="mt-3 divide-y divide-border rounded-xl border border-border" data-testid="time-day-list">
      {rows.map((s, i) => {
        const range = `${clockAt(day.date, s.startMin, tz)} – ${s.kind === 'entry' && s.running ? 'now' : clockAt(day.date, s.endMin, tz)}`
        if (s.kind === 'untracked')
          return (
            <li key={i} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm text-muted-foreground">
              <span aria-hidden className="lt-time-gap h-3 w-3 shrink-0 rounded-sm border border-dashed border-border" />
              <span className="tabular-nums">{range}</span>
              <span>Not logged · {mins(s.minutes)}</span>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onLog(segmentRange(s))}>
                <Plus className="h-3.5 w-3.5" /> Log this time
              </Button>
            </li>
          )
        const entry = byId.get(s.id)
        return (
          <li key={`${s.id}-${i}`} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
            <span aria-hidden className="h-3 w-3 shrink-0 rounded-sm" style={{ background: s.color }} />
            <span className="font-medium">{s.label}</span>
            <span className="text-muted-foreground tabular-nums">{range}</span>
            <span className="text-muted-foreground">{mins(s.minutes)}</span>
            {s.running && <Badge tone="success">Running</Badge>}
            {(s.continued || s.continues) && <Badge>{s.continued ? 'From the day before' : 'Continues tomorrow'}</Badge>}
            {s.note && <span className="min-w-0 basis-full truncate text-xs text-muted-foreground sm:basis-auto sm:flex-1">{s.note}</span>}
            {entry && (
              <span className="ml-auto flex gap-1">
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${s.label} ${range}`} onClick={() => onEdit(entry)}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${s.label} ${range}`} onClick={() => onDelete(entry)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

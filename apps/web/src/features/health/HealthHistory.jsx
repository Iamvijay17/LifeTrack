import { useState } from 'react'
import { ChevronLeft, ChevronRight, Droplets, Footprints, Moon, Scale, Star, Zap } from 'lucide-react'
import { HISTORY_METRIC_FILTERS, filterHistory, paginate } from '@lifetrack/core/healthTracking'
import { DEFAULT_SLEEP_GOAL_MINUTES } from '@lifetrack/core/sleep'
import { SLEEP_QUALITY_LABELS, sleepQualityLabel } from '@lifetrack/utils'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { useToday } from '@/hooks/useToday'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/form'
import { fmtDay, fmtDuration, fmtMl } from '@/lib/dates'
import { plural } from '@/lib/format'

/** One day's values in display order. Nothing logged means nothing shown, never a zero. */
export const logFacts = (h) =>
  [
    h.sleep_minutes != null && { icon: Moon, label: 'Sleep', text: fmtDuration(h.sleep_minutes) },
    h.sleep_quality && { icon: Star, label: 'Sleep quality', text: sleepQualityLabel(h.sleep_quality) },
    h.water_ml > 0 && { icon: Droplets, label: 'Water', text: fmtMl(h.water_ml) },
    h.steps > 0 && { icon: Footprints, label: 'Steps', text: h.steps.toLocaleString('en-IN') },
    h.energy_level && { icon: Zap, label: 'Energy', text: `${h.energy_level}/5` },
    h.weight_kg != null && { icon: Scale, label: 'Weight', text: `${h.weight_kg} kg` },
  ].filter(Boolean)

const NO_FILTERS = { date: '', quality: '', goal: '', has: '' }

/** Every daily log, newest first, with filters and pages; choosing one opens it in the daily log form. */
export function HealthHistory({ logs, onSelect, goalMinutes = DEFAULT_SLEEP_GOAL_MINUTES }) {
  const today = useToday()
  const [filters, setFilters] = useState(NO_FILTERS)
  const [page, setPage] = useState(0)
  const set = (key, value) => {
    setFilters((f) => ({ ...f, [key]: value }))
    setPage(0)
  }
  const { date, ...rest } = filters
  const found = filterHistory(logs, { ...rest, from: date, to: date }, { goalMinutes })
  const shown = paginate(found, page)
  const filtering = Object.values(filters).some(Boolean)
  return (
    <Card>
      <CardHeader>
        <CardTitle>History</CardTitle>
        {logs.length > 0 && (
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {filtering ? `${found.length} of ${plural(logs.length, 'log')}` : plural(logs.length, 'log')}
          </span>
        )}
      </CardHeader>
      <CardContent className="p-0 pt-2">
        {logs.length === 0 ? (
          <EmptyState
            icon={Moon}
            title="No daily logs yet"
            description="Log sleep, water, steps and energy once a day and your history and trends build up here. For example: 7h 30m sleep, 2.5 L water, 8,000 steps."
            action={<Button onClick={() => onSelect(today)}>Log today</Button>}
            className="m-4"
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 px-4 pb-3 md:px-5 lg:grid-cols-5">
              <Input
                type="date"
                aria-label="Find a date"
                placeholder="Find a date"
                max={today}
                value={filters.date}
                onChange={(e) => set('date', e.target.value)}
              />
              <Select aria-label="Sleep quality filter" value={filters.quality} onChange={(e) => set('quality', e.target.value)}>
                <option value="">Any quality</option>
                {SLEEP_QUALITY_LABELS.map((label, i) => (
                  <option key={label} value={String(i + 1)}>
                    {label}
                  </option>
                ))}
              </Select>
              <Select aria-label="Sleep goal filter" value={filters.goal} onChange={(e) => set('goal', e.target.value)}>
                <option value="">Any sleep length</option>
                <option value="met">Sleep goal met</option>
                <option value="missed">Sleep goal missed</option>
              </Select>
              <Select aria-label="Logged data filter" value={filters.has} onChange={(e) => set('has', e.target.value)}>
                {HISTORY_METRIC_FILTERS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
              {filtering && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setFilters(NO_FILTERS)
                    setPage(0)
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
            {found.length === 0 ? (
              <div className="border-t border-border/70 p-6 text-center text-sm text-muted-foreground">
                <p>No logs match these filters.</p>
                {filters.date && (
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => onSelect(filters.date)}>
                    Log {fmtDay(filters.date, 'd MMM yyyy')}
                  </Button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-border/70 border-t border-border/70">
                {shown.rows.map((h) => (
                  <li key={h.id}>
                    <button
                      onClick={() => onSelect(h.log_date)}
                      className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/40 md:px-5"
                    >
                      <span className="font-medium">
                        {fmtDay(h.log_date, h.log_date.slice(0, 4) === today.slice(0, 4) ? 'EEE, d MMM' : 'EEE, d MMM yyyy')}
                      </span>
                      <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        {logFacts(h).map(({ icon: Icon, label, text }) => (
                          <span key={label} className="inline-flex items-center gap-1 tabular-nums">
                            <Icon className="h-3 w-3" aria-hidden />
                            <span className="sr-only">{label}: </span>
                            {text}
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {shown.pages > 1 && (
              <nav aria-label="History pages" className="flex items-center justify-between border-t border-border/70 px-4 py-2 md:px-5">
                <Button variant="ghost" size="sm" disabled={shown.page === 0} onClick={() => setPage(shown.page - 1)}>
                  <ChevronLeft className="h-4 w-4" />
                  Newer
                </Button>
                <span className="text-xs text-muted-foreground">
                  Page {shown.page + 1} of {shown.pages}
                </span>
                <Button variant="ghost" size="sm" disabled={shown.page >= shown.pages - 1} onClick={() => setPage(shown.page + 1)}>
                  Older
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </nav>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

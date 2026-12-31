import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { DEFAULT_PERIOD, PERIOD_PRESETS, shiftPeriod } from '@/domain/finance'

/** Chooses which dates the Finance page covers. `period` is the selection, `resolved` what it means today. Filters are not touched. */
export function PeriodNav({ period, resolved, onChange }) {
  const noun = resolved.unit === 'month' && resolved.from.slice(0, 7) === resolved.to.slice(0, 7) ? 'month' : 'period'
  const moved = period.preset !== DEFAULT_PERIOD.preset || period.shift !== 0
  const choose = (e) => {
    const preset = e.target.value
    // A custom range starts as whatever is on screen, so it only needs adjusting.
    onChange(preset === 'custom' ? { preset, shift: 0, from: resolved.from, to: resolved.to } : { ...DEFAULT_PERIOD, preset })
  }
  const setDay = (key) => (e) => onChange({ preset: 'custom', shift: 0, from: resolved.from, to: resolved.to, [key]: e.target.value })
  return (
    <div className="flex flex-wrap items-center gap-2">
      {resolved.canShift && (
        <Button variant="outline" size="icon-sm" aria-label={`Previous ${noun}`} onClick={() => onChange(shiftPeriod(period, -1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
      )}
      <span className="min-w-[6.75rem] text-center sm:min-w-32 text-sm font-medium" aria-live="polite" data-testid="period-label">
        {resolved.label}
      </span>
      {resolved.canShift && (
        <Button variant="outline" size="icon-sm" aria-label={`Next ${noun}`} onClick={() => onChange(shiftPeriod(period, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      )}
      {moved && (
        <Button variant="ghost" size="sm" onClick={() => onChange(DEFAULT_PERIOD)}>
          This month
        </Button>
      )}
      <div className="ml-auto flex min-w-36 flex-wrap items-center gap-2 max-sm:flex-1">
        {period.preset === 'custom' && (
          <>
            <Input type="date" aria-label="From date" className="w-40" value={resolved.from} onChange={setDay('from')} />
            <Input type="date" aria-label="To date" className="w-40" value={resolved.to} onChange={setDay('to')} />
          </>
        )}
        <div className="w-full sm:w-40">
          <Select aria-label="Date range" value={period.preset} onChange={choose}>
            {PERIOD_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  )
}

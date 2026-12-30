import { useEffect, useState } from 'react'
import { Droplets } from 'lucide-react'
import { lastWaterEntry } from '@lifetrack/core/healthTracking'
import { waterDay } from '@lifetrack/core/nutrition'
import { fmtMl, formatNumber, timeStrInTz } from '@lifetrack/utils'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { Progress } from '@/components/ui/misc'
import { addWater, logWater, removeWaterLog } from '@/services/api'
import { useAction } from '@/hooks/useAction'
import { useTable } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useModuleLocks } from '@/features/security/useModuleLocks'

/**
 * Adds water to the day's total. Each drink is saved as an entry (the same ones Food & Nutrition lists), so "Undo" removes exactly the last one,
 * even after closing the dialog. Entries are Nutrition data: while Nutrition is locked, or the database has no entries table, only the day's total
 * changes and "Undo" takes back what was added in this dialog, newest first.
 */
export function WaterDialog({ open, onOpenChange, date }) {
  const { rows } = useTable('health_logs')
  const water = useTable('water_logs')
  const { settings } = useSettings()
  const locks = useModuleLocks()
  const keepsEntries = !locks.isLocked('nutrition') && !water.error
  const [custom, setCustom] = useState('')
  const [added, setAdded] = useState([]) // amounts added here without entries, newest last
  useEffect(() => setAdded([]), [open, date])
  const current = waterDay(
    water.rows,
    rows.find((h) => h.log_date === date),
    date,
  ).total
  const lastEntry = keepsEntries ? lastWaterEntry(water.rows, date) : null
  const [log, logging] = useAction(
    (ml) => (keepsEntries ? logWater(date, ml, timeStrInTz(new Date(), settings.timezone)) : addWater(date, ml)),
    { success: (_o) => 'Water logged' },
  )
  const [takeBack, undoing] = useAction((entry, ml) => (entry ? removeWaterLog(entry) : addWater(date, -ml)), {
    success: (_o) => 'Last drink removed',
  })
  const pending = logging || undoing || water.loading
  const add = async (ml) => {
    const ok = await log(ml)
    if (ok && !keepsEntries) setAdded((a) => [...a, ml])
    return ok
  }
  const undoAmount = lastEntry ? lastEntry.amount_ml : !keepsEntries && current > 0 ? added.at(-1) : undefined
  const undo = async () => {
    if ((await takeBack(lastEntry, undoAmount)) && !lastEntry) setAdded((a) => a.slice(0, -1))
  }
  const goal = settings.water_goal_ml
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Log water"
      description={`${fmtMl(current)}${goal ? ` of ${fmtMl(goal)}` : ''} today`}
    >
      <div className="space-y-4">
        {goal > 0 && <Progress value={(current / goal) * 100} tone="success" label="Water progress" />}
        <div className="grid grid-cols-4 gap-2">
          {[150, 250, 500, 1000].map((ml) => (
            <Button key={ml} variant="outline" disabled={pending} onClick={() => add(ml)}>
              <Droplets className="h-3.5 w-3.5" />
              {formatNumber(ml)}
            </Button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            const n = Math.floor(Number(custom))
            if (n > 0 && n <= 5000) {
              if (await add(n)) setCustom((now) => (now === custom ? '' : now)) // the next amount may be typed by now
            }
          }}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={5000}
            placeholder="Custom ml"
            aria-label="Custom amount in ml"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <Button type="submit" disabled={pending || !(Number(custom) > 0 && Number(custom) <= 5000)}>
            Add
          </Button>
        </form>
        {undoAmount != null && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={pending} onClick={undo}>
            Undo last {fmtMl(undoAmount)}
          </Button>
        )}
      </div>
    </Dialog>
  )
}

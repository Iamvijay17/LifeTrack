import { useState } from 'react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/form'
import { PAYMENT_METHODS, TX_TYPES, activeFilterCount } from '@/domain/finance'
import { cn } from '@/lib/utils'
import { MultiSelect } from './MultiSelect'
import { amountError, toQuery } from './filterState'

const typeLabel = (v) => TX_TYPES.find((t) => t.value === v)?.label ?? v

/** Search and filters for the whole page. `categories` are the ones there are to choose from. */
export function FilterBar({ filters: f, onChange, onClear, categories }) {
  const [open, setOpen] = useState(false) // collapsed on phones; always visible from `md` up
  const set = (key, value) => onChange({ ...f, [key]: value })
  const query = toQuery(f)
  const active = activeFilterCount({ ...query, q: '' })
  const error = amountError(f)
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            className="pl-8"
            placeholder="Search note, category or payment method"
            aria-label="Search transactions"
            value={f.q}
            onChange={(e) => set('q', e.target.value)}
          />
        </div>
        <Button variant="outline" className="md:hidden" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          Filters{active > 0 && ` (${active})`}
        </Button>
        {activeFilterCount(query) > 0 && (
          <Button variant="ghost" size="sm" onClick={onClear}>
            <X className="h-4 w-4" aria-hidden />
            Clear filters
          </Button>
        )}
      </div>
      <div className={cn('grid-cols-2 gap-2 md:grid md:grid-cols-3 lg:grid-cols-6', open ? 'grid' : 'hidden')}>
        <MultiSelect
          label="Types"
          allLabel="All types"
          options={TX_TYPES.map((t) => t.value)}
          format={typeLabel}
          value={f.types}
          onChange={(v) => set('types', v)}
        />
        <MultiSelect
          label="Categories"
          allLabel="All categories"
          options={categories}
          value={f.categories}
          onChange={(v) => set('categories', v)}
        />
        <MultiSelect
          label="Payment methods"
          allLabel="All methods"
          options={PAYMENT_METHODS}
          value={f.methods}
          onChange={(v) => set('methods', v)}
        />
        <Select aria-label="Recurring" value={f.recurring} onChange={(e) => set('recurring', e.target.value)}>
          <option value="">Recurring or not</option>
          <option value="yes">Recurring only</option>
          <option value="no">Not recurring</option>
        </Select>
        <Input
          inputMode="decimal"
          aria-label="Minimum amount"
          aria-invalid={!!error || undefined}
          placeholder="Min amount"
          value={f.minText}
          onChange={(e) => set('minText', e.target.value)}
        />
        <Input
          inputMode="decimal"
          aria-label="Maximum amount"
          aria-invalid={!!error || undefined}
          placeholder="Max amount"
          value={f.maxText}
          onChange={(e) => set('maxText', e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </Card>
  )
}

import { useEffect, useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { Popup, usePopup } from '@/components/ui/popup'
import { Checkbox } from '@/components/ui/form'
import { cn } from '@/lib/utils'

/** A filter that takes several values: a button showing what is chosen, opening a list of checkboxes. Nothing chosen = all. */
export function MultiSelect({ label, allLabel, options, value, onChange, format = (v) => v }) {
  const button = useRef(null)
  const [open, setOpen, anchorRef, popupRef] = usePopup({ onEscape: () => button.current?.focus() })
  useEffect(() => {
    if (open) popupRef.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [open, popupRef])
  const shown = value.length === 0 ? allLabel : value.length === 1 ? format(value[0]) : `${value.length} ${label.toLowerCase()}`
  const toggle = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
  return (
    <div ref={anchorRef} className="relative min-w-0">
      <button
        ref={button}
        type="button"
        aria-label={`${label}: ${shown}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn('lt-field flex h-11 items-center justify-between gap-2 text-left md:h-9', value.length > 0 && 'border-mod/60')}
      >
        <span className="truncate">{shown}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <Popup open={open} anchorRef={anchorRef} popupRef={popupRef} matchWidth role="group" aria-label={label} className="min-w-44">
        {options.length === 0 && <p className="px-2.5 py-2 text-xs text-muted-foreground">Nothing to choose yet.</p>}
        {options.map((o) => (
          <Checkbox
            key={o}
            checked={value.includes(o)}
            onChange={() => toggle(o)}
            label={format(o)}
            className="relative flex w-full rounded-sm px-2.5 py-2 hover:bg-muted md:py-1.5"
          />
        ))}
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="w-full border-t border-border px-2.5 py-2 text-left text-xs text-mod-text hover:bg-muted"
          >
            Clear selection
          </button>
        )}
      </Popup>
    </div>
  )
}

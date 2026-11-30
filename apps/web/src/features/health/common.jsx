/** A row of label / value facts, used by the Health tabs. Empty values show a dash, never a zero. */
export function Facts({ items, className = 'grid-cols-2 lg:grid-cols-4' }) {
  return (
    <dl className={`grid gap-x-4 gap-y-3 text-sm ${className}`}>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

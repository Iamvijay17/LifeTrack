import { Suspense } from 'react'
import { DASHBOARD_RANGES } from '@lifetrack/core/moduleDashboards'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Segmented } from '@/components/ui/misc'
import { PageSkeleton } from '@/components/shared/states'
import { cn } from '@/lib/utils'

/** Holds a module's dashboard while its charts load; the rest of the page never waits for them. */
export const DashboardLoader = ({ children }) => <Suspense fallback={<PageSkeleton variant="chart" />}>{children}</Suspense>

/** The period a dashboard covers. `days` is a number. */
export function RangeRow({ days, onDays, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">{children}</p>
      <Segmented aria-label="Period" value={String(days)} onChange={(v) => onDays(Number(v))} options={DASHBOARD_RANGES} />
    </div>
  )
}

export const Panel = ({ title, hint, className, children }) => (
  <Card className={className}>
    <CardHeader>
      <CardTitle>{title}</CardTitle>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
)

export const EmptyLine = ({ children }) => <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>

/**
 * Named horizontal bars on one shared scale. Each row is `{ key, name, text, parts: [{ value, className }], onClick? }`; `text` says the
 * numbers in words, so the bar itself is decoration. `max` fixes the scale (100 for percentages).
 */
export function BarList({ rows, max, label }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.parts.reduce((a, p) => a + p.value, 0)))
  return (
    <ul aria-label={label} className="space-y-1">
      {rows.map((r) => {
        const Row = r.onClick ? 'button' : 'div'
        return (
          <li key={r.key ?? r.name}>
            <Row
              {...(r.onClick ? { type: 'button', onClick: r.onClick } : {})}
              className={cn('-mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left', r.onClick && 'lt-press hover:bg-muted/60')}
            >
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium">{r.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{r.text}</span>
              </span>
              <span aria-hidden className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted">
                {r.parts.map(
                  (p, i) =>
                    p.value > 0 && (
                      <span key={i} className={cn('h-full rounded-full', p.className)} style={{ width: `${(p.value / top) * 100}%` }} />
                    ),
                )}
              </span>
            </Row>
          </li>
        )
      })}
    </ul>
  )
}

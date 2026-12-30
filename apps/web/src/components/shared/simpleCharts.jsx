import { GhostBars } from '@/components/loaders/SkeletonLoader'
import { lazyFile } from '@/lib/lazyFile'
import { ChartBox, seriesSummary } from './chartParts'

// Charts that a page shows among other things. The chart library is large (about 100 KB), so it is fetched after the page: the place of the chart, the text for
// screen readers and the reason for an empty one are there from the start. A page calls `drawings.prefetch()` while it reads its data.
export const drawings = lazyFile(() => import('./drawings'))

const Bars = drawings.part('Bars', <GhostBars className="lt-delayed h-full" />)
const Ring = drawings.part('Ring', ({ inner, outer }) => (
  <div aria-hidden className="lt-delayed grid h-full place-items-center">
    <span className="rounded-full border-muted" style={{ width: 2 * outer, height: 2 * outer, borderWidth: outer - inner }} />
  </div>
))

/** One number per row of `rows` ({ label, [dataKey] }), as bars. `about` names the series in words. */
export const BarsChart = ({ rows, dataKey, name, about, unit = '', lines = true, whole = false, ...box }) => (
  <ChartBox {...box} summary={seriesSummary(about, rows, dataKey, unit)}>
    <Bars rows={rows} dataKey={dataKey} name={name} unit={unit} lines={lines} whole={whole} />
  </ChartBox>
)

/** The shares of a whole: `parts` is [{ key, label, value, color }], `format` the text of a value. */
export const RingChart = ({ parts, format, inner, outer, gap, corner = 0, ...box }) => (
  <ChartBox {...box}>
    <Ring parts={parts} format={format} inner={inner} outer={outer} gap={gap} corner={corner} />
  </ChartBox>
)

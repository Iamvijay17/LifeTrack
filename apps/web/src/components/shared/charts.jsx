import { Area, Bar, CartesianGrid, Legend, Line, Pie, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { motionOff } from '@/components/motion/tokens'
import { ChartBox } from './chartParts'
export { C, G, PALETTE, seriesSummary } from './chartParts'

// A snappy, shared rhythm for every chart in the app instead of Recharts' default 1.5 seconds, and none at all for reduced motion.
for (const series of [Bar, Line, Area, Pie]) {
  if (series.defaultProps) {
    series.defaultProps.animationDuration = 650
    series.defaultProps.animationEasing = 'ease-out'
    series.defaultProps.isAnimationActive = !motionOff()
  }
}

const tick = { fill: 'var(--c-axis)', fontSize: 11 }
/** Labels that do not all fit are left out evenly (every 2nd, every 3rd), so a week reads Mon, Wed, Fri and never Mon, Tue, Fri. */
export const xAxis = (p = {}) => (
  <XAxis tick={tick} tickLine={false} axisLine={false} tickMargin={8} interval="equidistantPreserveStart" minTickGap={6} {...p} />
)
export const yAxis = (p = {}) => <YAxis tick={tick} tickLine={false} axisLine={false} width={36} {...p} />
export const grid = () => <CartesianGrid stroke="var(--c-grid)" strokeDasharray="3 5" vertical={false} />
export const tooltip = (p = {}) => (
  <Tooltip
    cursor={{ fill: 'rgb(var(--mod) / 0.08)', radius: 8 }}
    animationDuration={120}
    separator=": "
    contentStyle={{
      background: 'rgb(var(--card))',
      border: '1px solid rgb(var(--border))',
      borderRadius: 12,
      boxShadow: 'var(--shadow-overlay)',
      fontSize: 12,
      padding: '8px 12px',
      color: 'rgb(var(--foreground))',
    }}
    labelStyle={{ color: 'rgb(var(--muted-foreground))', marginBottom: 2 }}
    itemStyle={{ color: 'rgb(var(--foreground))', fontVariantNumeric: 'tabular-nums' }}
    {...p}
  />
)

/** The legend above a chart with several series. */
export const legend = () => (
  <Legend
    verticalAlign="top"
    align="right"
    height={28}
    iconType="circle"
    iconSize={8}
    wrapperStyle={{ fontSize: 12, color: 'var(--c-axis)' }}
  />
)

/** The drawing itself, as large as the box it is in. */
export const Plot = ({ children }) => (
  <ResponsiveContainer width="100%" height="100%" debounce={60}>
    {children}
  </ResponsiveContainer>
)

/** A chart in its box (see ChartBox for `height`, `empty`, `emptyText` and `summary`). */
export const Chart = ({ children, ...box }) => (
  <ChartBox {...box}>
    <Plot>{children}</Plot>
  </ChartBox>
)

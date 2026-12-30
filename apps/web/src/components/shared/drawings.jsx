import { Bar, BarChart, Cell, Pie, PieChart } from 'recharts'
import { G, Plot, grid, tooltip, xAxis, yAxis } from './charts'

// The drawings of simpleCharts.jsx, which fetches this file on demand: they are all that needs the chart library.

export const Bars = ({ rows, dataKey, name, unit, lines, whole }) => (
  <Plot>
    <BarChart data={rows}>
      {lines && grid()}
      {xAxis({ dataKey: 'label' })}
      {yAxis({ allowDecimals: !whole })}
      {tooltip({ formatter: (v) => [`${v}${unit}`, name] })}
      <Bar dataKey={dataKey} fill={G.mod} radius={[6, 6, 2, 2]} />
    </BarChart>
  </Plot>
)

export const Ring = ({ parts, inner, outer, gap, corner, format }) => (
  <Plot>
    <PieChart>
      <Pie
        data={parts}
        dataKey="value"
        nameKey="label"
        innerRadius={inner}
        outerRadius={outer}
        paddingAngle={gap}
        cornerRadius={corner}
        stroke="none"
      >
        {parts.map((p) => (
          <Cell key={p.key} fill={p.color} aria-label={p.label} />
        ))}
      </Pie>
      {tooltip({ formatter: (v, label) => [format(v), label] })}
    </PieChart>
  </Plot>
)

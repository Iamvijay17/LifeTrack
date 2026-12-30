import { Area, AreaChart, Bar, BarChart, ComposedChart, Legend, Line } from 'recharts'
import { C, G, Plot, grid, tooltip, xAxis, yAxis } from '@/components/shared/charts'

// The drawings of FinanceCharts.jsx, which fetches this file on demand: they are all that needs the chart library.

export const TrendChart = ({ series, money }) => (
  <Plot>
    <ComposedChart data={series}>
      {grid()}
      {xAxis({ dataKey: 'label', minTickGap: 8 })}
      {yAxis({ tickFormatter: (v) => money(v, { compact: true }), width: 56 })}
      {tooltip({ formatter: (v) => money(v) })}
      <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
      <Bar name="Income" dataKey="income" fill={G.success} radius={[5, 5, 2, 2]} />
      <Bar name="Expenses" dataKey="expense" fill={G.danger} radius={[5, 5, 2, 2]} />
      <Bar name="Savings" dataKey="savings" fill={G.violet} radius={[5, 5, 2, 2]} />
      <Line name="Cash flow" dataKey="net" stroke={C.mod} strokeWidth={2} dot={false} />
    </ComposedChart>
  </Plot>
)

export function SpreadChart({ spread, basis, noun, money }) {
  const color = basis === 'expense' ? C.danger : C.mod
  return (
    <Plot>
      {/* One or two points make no line: bars show them. */}
      {spread.length < 3 ? (
        <BarChart data={spread}>
          {xAxis({ dataKey: 'label' })}
          {tooltip({ formatter: (v) => money(Math.round(v * 100)) })}
          <Bar name={noun} dataKey="amount" fill={color} radius={[5, 5, 2, 2]} maxBarSize={48} />
        </BarChart>
      ) : (
        <AreaChart data={spread}>
          {xAxis({ dataKey: 'label', minTickGap: 18 })}
          {tooltip({ formatter: (v) => [money(Math.round(v * 100)), noun] })}
          <Area
            type="monotone"
            dataKey="amount"
            stroke={color}
            strokeWidth={2.5}
            fill={basis === 'expense' ? G.dangerArea : color}
            fillOpacity={basis === 'expense' ? 1 : 0.15}
            dot={false}
            activeDot={{ r: 4 }}
          />
        </AreaChart>
      )}
    </Plot>
  )
}

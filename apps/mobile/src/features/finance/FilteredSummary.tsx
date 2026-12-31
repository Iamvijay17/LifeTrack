import { Text, View } from 'react-native'
import { fmtDay, plural } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { ProgressBar } from '../../ui/controls'
import { Button, Card, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'
import type { MoneyStats } from '../../lib/coreTypes'

type Group = { key: string; paise: number; count: number; share: number }

/** The numbers for exactly the filtered transactions (`stats` is transactionStats() of them). */
export function FilteredSummary({ stats: s, total, periodLabel, money, onClear, onShowList }: { stats: MoneyStats; total: number; periodLabel: string; money: (p: number) => string; onClear: () => void; onShowList: () => void }) {
  const { colors } = useTheme()
  const row = (label: string, value: string, sub?: string) => (
    <View key={label} style={{ flexBasis: '46%', flexGrow: 1 }}>
      <Txt variant="small" muted>{label}</Txt>
      <Text style={{ color: colors.foreground, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{value}</Text>
      {sub ? <Txt variant="small" muted>{sub}</Txt> : null}
    </View>
  )
  const one = (t: RowOf<'transactions'>) => `${t.note || t.category} · ${fmtDay(t.txn_date, 'd MMM yyyy')}`
  const breakdown = (title: string, groups: Group[]) => (
    <View style={{ gap: 6 }}>
      <Txt variant="small" muted>{title}</Txt>
      {groups.slice(0, 6).map((g) => (
        <View key={g.key} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: colors.foreground }}>{g.key}</Text>
            <Text style={{ color: colors.mutedForeground, fontVariant: ['tabular-nums'] }}>{money(g.paise)} · {Math.round(g.share * 100)}% · {g.count}</Text>
          </View>
          <ProgressBar value={g.share * 100} label={g.key} />
        </View>
      ))}
    </View>
  )
  return (
    <Card>
      <Txt variant="heading">Filtered results</Txt>
      <Txt variant="small" muted>{s.count} of {plural(total, 'transaction')} · {periodLabel}</Txt>
      {s.count === 0 ? <Txt muted>No transactions match these filters.</Txt> : (<>
        <Button title="Show in list" variant="ghost" onPress={onShowList} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {row('Expenses', money(s.expense))}
          {row('Income', money(s.income))}
          {row('Savings', money(s.savings))}
          {row('Net', money(s.net))}
          {row(`Average ${s.basis}`, money(s.average ?? 0))}
          {row('Transactions', String(s.count))}
          {s.highest && row(`Largest ${s.basis}`, money(s.highest.amount_paise), one(s.highest))}
          {s.lowest && row(`Smallest ${s.basis}`, money(s.lowest.amount_paise), one(s.lowest))}
        </View>
        {breakdown(`By category (${s.basis})`, s.categories)}
        {breakdown(`By payment method (${s.basis})`, s.methods)}
      </>)}
      <Button title="Clear filters" variant="ghost" onPress={onClear} />
    </Card>
  )
}

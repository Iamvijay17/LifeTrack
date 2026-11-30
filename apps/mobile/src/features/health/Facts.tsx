import { Text, View } from 'react-native'
import { useTheme } from '../../providers/ThemeProvider'
import { Txt } from '../../ui'

/** A wrap of label / value facts. Empty values show a dash, never a zero. */
export function Facts({ items }: { items: [string, string | number | null | undefined][] }) {
  const { colors } = useTheme()
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginVertical: 8 }}>
      {items.map(([k, v]) => <View key={k} style={{ flexBasis: '45%', flexGrow: 1 }}><Txt variant="small" muted>{k}</Txt><Text style={{ color: colors.foreground, fontWeight: '500' }}>{v ?? '—'}</Text></View>)}
    </View>
  )
}

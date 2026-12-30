import { useState, useSyncExternalStore } from 'react'
import { Text, View } from 'react-native'
import { describeEntry, fieldLabel, showValue, timeAgo } from '@lifetrack/core/offlineDescribe'
import { store } from '../../data/client'
import type { Waiting } from '../../data/sync'
import { sync } from '../../data/syncDevice'
import { useNow } from '../../hooks/useNow'
import { useTheme } from '../../providers/ThemeProvider'
import { Button, Txt } from '../../ui'
import { Badge } from '../../ui/controls'
import { PressableScale } from '../../ui/motion'
import { Sheet } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { choiceOf, headline, stateOf } from './words'

type Side = 'mine' | 'theirs'

/** How many changes are not saved to the account yet, and whether they are on their way. */
export const useSyncStatus = () => useSyncExternalStore(sync.subscribe, sync.getStatus)
/** What describeEntry asks for: only a habit tick needs a name from another table. */
const nameOf = (table: string, id: string) => (table === 'habits' ? store.shown(table).find((r) => r.id === id)?.name : undefined)

/** The changes that are not saved to the account yet, and what the person can do about each. `note`: how old the rest of what they see is. */
export function WaitingSheet({ visible, onClose, note }: { visible: boolean; onClose: () => void; note?: string | null }) {
  return <Sheet visible={visible} title="Changes on this phone" closeLabel="Close" onClose={onClose}><WaitingList note={note} /></Sheet>
}

function WaitingList({ note }: { note?: string | null }) {
  const status = useSyncStatus()
  const entries = useSyncExternalStore(sync.subscribe, sync.entries)
  const now = useNow(30_000)
  return (
    <>
      <View accessibilityLiveRegion="polite"><Txt>{headline(status)}</Txt></View>
      {note ? <Txt variant="small" muted>{note}</Txt> : null}
      {entries.map((e) => <Entry key={e.id} entry={e} now={now} />)}
      {status.total || status.offline ? <Button title="Try now" variant="ghost" loading={status.sending} onPress={() => { sync.tryNow(); void store.refetchLoaded() }} /> : null}
    </>
  )
}

function Entry({ entry, now }: { entry: Waiting; now: number }) {
  const { colors, radius } = useTheme()
  const { title, what } = describeEntry(entry, nameOf)
  const { label, tone } = stateOf(entry, now)
  return (
    <View testID="waiting-change" style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 16, fontWeight: '600' }}>{title}</Text>
          <Txt variant="small" muted>{`${what} · ${timeAgo(entry.createdAt, now)}`}</Txt>
        </View>
        <Badge tone={tone}>{label}</Badge>
      </View>
      {entry.status === 'failed' ? <Refused entry={entry} title={title} /> : null}
      {entry.status === 'conflict' ? <Choice entry={entry} title={title} /> : null}
    </View>
  )
}

function Refused({ entry, title }: { entry: Waiting; title: string }) {
  const { colors } = useTheme()
  const discard = async () => {
    // The one way a change can be lost, so it asks first.
    if (await confirm('Discard this change?', 'It will not be saved to your account and cannot be recovered.', 'Discard')) sync.discard(entry.id)
  }
  return (
    <>
      <Txt variant="small" style={{ color: colors.danger }}>{entry.lastError || 'The server did not accept this change.'}</Txt>
      <TwoButtons>
        <Button title="Discard" accessibilityLabel={`Discard: ${title}`} variant="ghost" onPress={() => { void discard() }} />
        <Button title="Try again" accessibilityLabel={`Try again: ${title}`} onPress={() => sync.retry(entry.id)} />
      </TwoButtons>
    </>
  )
}

/** The same thing was changed here and on another device. */
function Choice({ entry, title }: { entry: Waiting; title: string }) {
  const [picks, setPicks] = useState<Record<string, Side>>({})
  const { why, mine, theirs, byField } = choiceOf(entry)
  const fields = entry.conflict!.fields
  const pickOf = (key: string): Side => picks[key] ?? 'mine'
  return (
    <>
      <Txt variant="small" muted>{why}</Txt>
      {fields.map((f) => {
        const side = (which: Side, device: string) => <Version device={device} value={showValue(f[which], f.key)} picked={byField ? pickOf(f.key) === which : undefined} onPick={() => setPicks({ ...picks, [f.key]: which })} />
        return (
          <View key={f.key} style={{ gap: 6 }}>
            <Txt variant="small" style={{ fontWeight: '600' }}>{fieldLabel(f.key)}</Txt>
            {byField ? side('mine', 'This phone') : null}
            {entry.conflict!.reason === 'deleted' ? null : side('theirs', 'Other device')}
          </View>
        )
      })}
      <TwoButtons>
        <Button title={theirs} accessibilityLabel={`${theirs}: ${title}`} variant="ghost" onPress={() => sync.resolve(entry.id, 'theirs')} />
        <Button title={mine} accessibilityLabel={`${mine}: ${title}`} onPress={() => sync.resolve(entry.id, byField ? Object.fromEntries(fields.map((f) => [f.key, pickOf(f.key)])) : 'mine')} />
      </TwoButtons>
    </>
  )
}

/** One device's value of a field; one of two to pick from, unless `picked` is undefined. */
function Version({ device, value, picked, onPick }: { device: string; value: string; picked?: boolean; onPick: () => void }) {
  const { colors, radius } = useTheme()
  const box = { borderWidth: 1, borderRadius: radius.md, borderColor: picked ? colors.primary : colors.border, padding: 10, gap: 2 }
  const text = <><Txt variant="small" muted>{device}</Txt><Text style={{ color: colors.foreground, fontSize: 15 }}>{value}</Text></>
  if (picked === undefined) return <View style={box}>{text}</View>
  return (
    <PressableScale accessibilityRole="radio" accessibilityState={{ checked: picked }} accessibilityLabel={`${device}: ${value}`} onPress={onPick} scaleTo={0.985} style={{ ...box, minHeight: 48 }}>
      {text}
    </PressableScale>
  )
}

const TwoButtons = ({ children }: { children: React.ReactNode[] }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children.map((b, i) => <View key={i} style={{ flexGrow: 1, flexBasis: '45%' }}>{b}</View>)}</View>
)

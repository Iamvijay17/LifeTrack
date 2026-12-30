import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { snoozeOptions, validateSnooze } from '@lifetrack/core/notifications'
import { addDays, localDayMinutes, zonedToMs } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { DateField, TimeField } from '../../ui/controls'
import { Sheet, afterSheetClose } from '../../ui/Sheet'
import { Button, Txt } from '../../ui'
import type { NotificationSettings } from './settingsWriter'
import type { Notice } from './actions'

/** The shared snooze choices, each saying when it lands, and a date and time of your own. `n` is the notification to snooze, or null when closed. */
export function SnoozeSheet({ n, tz, settings, when, onSnooze, onClose }: {
  n: Notice | null; tz: string; settings: NotificationSettings; when: (ms: number, nowMs?: number) => string; onSnooze: (n: Notice, untilMs: number) => void; onClose: () => void
}) {
  const { colors } = useTheme()
  const [own, setOwn] = useState<{ date: string; time: string } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { setOwn(null); setError('') }, [n?.id])
  const options = (nowMs: number) => snoozeOptions(nowMs, tz, settings)
  // A failed save raises an alert, which iOS drops while the sheet is still closing.
  const choose = (untilMs: number) => { if (!n) return; onClose(); afterSheetClose(() => onSnooze(n, untilMs)) }
  const ownMs = own ? zonedToMs(own.date, own.time, tz) : NaN
  const now = Date.now()
  const edit = (patch: Partial<{ date: string; time: string }>) => { setOwn((o) => ({ ...o!, ...patch })); setError('') }
  return (
    <Sheet visible={!!n} title="Snooze until…" onClose={onClose}
      footer={own ? <Button title="Snooze" onPress={() => { const problem = validateSnooze(ownMs, Date.now()); if (problem) setError(problem); else choose(ownMs) }} /> : undefined}>
      <Txt muted>{n?.title ?? ''}</Txt>
      {own ? (<>
        <DateField label="Date" value={own.date} onChange={(date) => edit({ date })} />
        <View style={{ flexDirection: 'row' }}><TimeField label={`Time (${tz})`} value={own.time} onChange={(time) => edit({ time })} /></View>
        {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{error}</Text>
          : !validateSnooze(ownMs, now) ? <Txt variant="small" muted>{`It comes back ${when(ownMs, now)}.`}</Txt> : null}
      </>) : (<>
        {options(now).map((o) => (
          // The time saved is worked out when you choose, so "1 hour" is an hour from the tap.
          <Button key={o.id} variant="ghost" title={`${o.label} · ${when(o.at, now)}`} onPress={() => choose(options(Date.now()).find((x) => x.id === o.id)?.at ?? o.at)} />
        ))}
        <Button title="Pick date & time…" variant="ghost" onPress={() => setOwn({ date: addDays(localDayMinutes(Date.now(), tz).date, 1), time: settings.morning })} />
      </>)}
    </Sheet>
  )
}

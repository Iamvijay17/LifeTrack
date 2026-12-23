import { colors as palette, type ColorName } from '@lifetrack/design-tokens'
import { fmtMl } from '@lifetrack/core/nutrition'
import { FlexWidget, SvgWidget, TextWidget, type WidgetInfo } from 'react-native-android-widget'
import { SCORE_DAYS, WATER_STEP_ML, type WidgetItem, type WidgetSnapshot } from './snapshot'
import type { WidgetNote, WidgetState } from './widgetService'

// The picture on the home screen. The library turns these elements into Android views in the background, so this file has no hooks, no theme context and no
// animation: everything comes in as props, and colours are read from the shared tokens.

type Scheme = 'light' | 'dark'
type Hex = `#${string}`
type Size = Pick<WidgetInfo, 'width' | 'height'> & { fontScale: number }
const hex = (scheme: Scheme, name: ColorName): Hex => `#${palette[scheme][name].map((n) => n.toString(16).padStart(2, '0')).join('')}`
const link = (path: string) => ({ clickAction: 'OPEN_URI', clickActionData: { uri: `lifetrack://${path}` } })

export const NOTES: Record<WidgetNote, string> = {
  saving: 'Saving…',
  offline: 'Offline. Showing the last update.',
  'offline-not-saved': 'Offline. That was not saved.',
  unconfirmed: 'Could not confirm. Check in LifeTrack.',
  failed: 'That was not saved. Open LifeTrack.',
  'new-day': 'It is a new day. Tap again.',
}
const MESSAGES = {
  loading: ['LifeTrack', 'Loading today…'],
  'signed-out': ['Signed out', 'Tap to sign in to LifeTrack.'],
  locked: ['LifeTrack is locked', 'The widget stays private while a lock is on.'],
  unavailable: ['Can’t update right now', 'Tap to open LifeTrack.'],
} as const

const PAD = 12
/** Heights in dp at the normal font size; larger system fonts get taller rows, so text is not cut off. */
const HEIGHTS = { header: 40, water: 48, row: 40, foot: 20 }
const grow = (fontScale: number) => Math.min(1.5, Math.max(1, fontScale || 1))
/** How many task and habit rows fit under the header and the water. */
export const rowsThatFit = ({ height, fontScale }: Size) => {
  const k = grow(fontScale)
  return Math.max(0, Math.floor((height - PAD * 2 - (HEIGHTS.header + HEIGHTS.water + HEIGHTS.foot) * k) / (HEIGHTS.row * k)))
}

const circle = (done: boolean, scheme: Scheme) => done
  ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${hex(scheme, 'success')}"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="${hex(scheme, 'card')}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="${hex(scheme, 'mutedForeground')}" stroke-width="2"/></svg>`

function Stat({ value, label, spoken, scheme }: { value: string; label: string; spoken: string; scheme: Scheme }) {
  return (
    <FlexWidget {...link('')} accessibilityLabel={spoken} style={{ flexDirection: 'column', alignItems: 'flex-end', marginLeft: 14 }}>
      <TextWidget text={value} maxLines={1} style={{ fontSize: 17, fontWeight: '700', color: hex(scheme, 'secondary') }} />
      <TextWidget text={label} maxLines={1} style={{ fontSize: 11, color: hex(scheme, 'mutedForeground') }} />
    </FlexWidget>
  )
}

function Row({ item, date, scheme, height }: { item: WidgetItem; date: string; scheme: Scheme; height: number }) {
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent', height }}>
      <FlexWidget clickAction="TOGGLE" clickActionData={{ kind: item.kind, id: item.id, done: !item.done, date }} accessibilityLabel={`${item.done ? 'Mark not done' : 'Complete'} ${item.title}`}
        style={{ width: 44, height, alignItems: 'center', justifyContent: 'center' }}>
        <SvgWidget svg={circle(item.done, scheme)} style={{ width: 24, height: 24 }} />
      </FlexWidget>
      <FlexWidget {...link(item.kind === 'task' ? 'planner' : 'habits')} accessibilityLabel={`${item.title}, ${item.kind}${item.done ? ', done' : ''}`}
        style={{ flex: 1, height, flexDirection: 'row', alignItems: 'center' }}>
        <FlexWidget style={{ flex: 1 }}>
          <TextWidget text={item.title} maxLines={1} truncate="END" style={{ fontSize: 14, color: hex(scheme, item.done ? 'mutedForeground' : 'foreground') }} />
        </FlexWidget>
        {item.time ? <TextWidget text={item.time} maxLines={1} style={{ fontSize: 12, marginLeft: 8, color: hex(scheme, 'mutedForeground') }} /> : null}
      </FlexWidget>
    </FlexWidget>
  )
}

function Water({ s, claim, scheme, height }: { s: WidgetSnapshot; claim: string; scheme: Scheme; height: number }) {
  const part = s.waterGoalMl > 0 ? Math.min(100, Math.round((s.waterMl / s.waterGoalMl) * 100)) : 0
  const amount = s.waterGoalMl > 0 ? `${fmtMl(s.waterMl)} of ${fmtMl(s.waterGoalMl)}` : fmtMl(s.waterMl)
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent', height }}>
      <FlexWidget {...link('module/nutrition')} accessibilityLabel={`Water today ${amount}`} style={{ flex: 1, height, justifyContent: 'center', marginRight: 12 }}>
        <TextWidget text={`Water ${amount}`} maxLines={1} truncate="END" style={{ fontSize: 13, color: hex(scheme, 'foreground') }} />
        {s.waterGoalMl > 0 ? (
          <FlexWidget style={{ flexDirection: 'row', width: 'match_parent', height: 6, borderRadius: 3, marginTop: 5, backgroundColor: hex(scheme, 'muted'), overflow: 'hidden' }}>
            {part > 0 ? <FlexWidget style={{ flex: part, height: 6, borderRadius: 3, backgroundColor: hex(scheme, 'primary') }} /> : null}
            {part < 100 ? <FlexWidget style={{ flex: 100 - part, height: 6 }} /> : null}
          </FlexWidget>
        ) : null}
      </FlexWidget>
      <FlexWidget clickAction="ADD_WATER" clickActionData={{ claim }} accessibilityLabel={`Add ${WATER_STEP_ML} ml of water`}
        style={{ height: height - 8, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: hex(scheme, 'primarySolid') }}>
        <TextWidget text={`+${WATER_STEP_ML} ml`} maxLines={1} style={{ fontSize: 13, fontWeight: '600', color: hex(scheme, 'primaryForeground') }} />
      </FlexWidget>
    </FlexWidget>
  )
}

const frame = (scheme: Scheme) => ({
  width: 'match_parent', height: 'match_parent', padding: PAD, borderRadius: 22, borderWidth: 1, borderColor: hex(scheme, 'border'), backgroundColor: hex(scheme, 'card'),
} as const)

export function TodayWidget({ state, scheme, size }: { state: WidgetState; scheme: Scheme; size: Size }) {
  if (state.kind !== 'ready') {
    const [title, text] = MESSAGES[state.kind]
    return (
      <FlexWidget clickAction="OPEN_APP" accessibilityLabel={`${title}. ${text}`} style={{ ...frame(scheme), alignItems: 'center', justifyContent: 'center' }}>
        <TextWidget text={title} maxLines={1} style={{ fontSize: 16, fontWeight: '700', color: hex(scheme, 'foreground') }} />
        <TextWidget text={text} maxLines={3} style={{ fontSize: 13, marginTop: 4, textAlign: 'center', color: hex(scheme, 'mutedForeground') }} />
      </FlexWidget>
    )
  }
  const { snapshot: s, note, claim } = state
  const k = grow(size.fontScale)
  const shown = s.items.slice(0, rowsThatFit(size))
  const more = s.total - shown.length
  const progress = s.total === 0 ? 'Nothing planned' : `${s.done} of ${s.total} done`
  const foot = note ? NOTES[note] : s.total === 0 ? 'Add a task or a habit in LifeTrack.' : shown.length && more > 0 ? `${more} more in LifeTrack` : ''
  return (
    <FlexWidget {...link('')} accessibilityLabel={`LifeTrack today. ${progress}.`} style={{ ...frame(scheme), flexDirection: 'column' }}>
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent', height: HEIGHTS.header * k }}>
        <FlexWidget {...link('planner')} accessibilityLabel={`Today. ${progress}`} style={{ flex: 1, flexDirection: 'column' }}>
          <TextWidget text="Today" maxLines={1} style={{ fontSize: 17, fontWeight: '700', color: hex(scheme, 'foreground') }} />
          <TextWidget text={progress} maxLines={1} truncate="END" style={{ fontSize: 12, color: hex(scheme, 'mutedForeground') }} />
        </FlexWidget>
        <Stat value={s.score == null ? '–' : String(s.score)} label={`Life Score, ${SCORE_DAYS}d`} spoken={s.score == null ? 'No Life Score yet' : `Life Score ${s.score} out of 100 over ${SCORE_DAYS} days`} scheme={scheme} />
        <Stat value={String(s.streak)} label="Day streak" spoken={`${s.streak} day streak`} scheme={scheme} />
      </FlexWidget>
      <Water s={s} claim={claim} scheme={scheme} height={HEIGHTS.water * k} />
      {shown.map((i) => <Row key={`${i.kind}-${i.id}`} item={i} date={s.today} scheme={scheme} height={HEIGHTS.row * k} />)}
      {foot ? <TextWidget text={foot} maxLines={1} truncate="END" {...link(note === null && more > 0 ? 'planner' : '')} style={{ fontSize: 12, marginTop: 2, color: hex(scheme, 'mutedForeground') }} /> : null}
    </FlexWidget>
  )
}

/** Both looks at once: Android switches between them with the phone's theme, no redraw needed. A light or dark choice in LifeTrack's settings wins. */
export function renderToday(state: WidgetState, info: Pick<WidgetInfo, 'width' | 'height' | 'screenInfo'>) {
  const size = { width: info.width, height: info.height, fontScale: info.screenInfo?.fontScale ?? 1 }
  const chosen = state.kind === 'ready' ? state.snapshot.theme : 'system'
  const as = (scheme: Scheme) => <TodayWidget state={state} scheme={chosen === 'system' ? scheme : chosen} size={size} />
  return { light: as('light'), dark: as('dark') }
}

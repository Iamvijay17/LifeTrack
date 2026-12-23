import { memo, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Pressable, SectionList, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { highlightParts } from '@lifetrack/core/globalSearch'
import { closedModules } from '@lifetrack/core/moduleLocks'
import { MODULES } from '../../lib/modules'
import { useAuth } from '../../providers/AuthProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { SecurityContext } from '../security/SecurityProvider'
import { moduleForSegment, useAccent } from '../../ui/accent'
import { EmptyState } from '../../ui/controls'
import { IconTile, PressableScale, Skeleton } from '../../ui/motion'
import { Txt, type InputRef } from '../../ui'
import { recentSearches } from './index'
import { LIMIT, detailsOf, groupResults, labelOf, routeOf, type SearchResult } from './search'
import { useSearch } from './useSearch'

/** Text with the searched words marked. */
function Marked({ text, terms, size, color, bold, lines }: { text: string; terms: string[]; size: number; color: string; bold?: boolean; lines: number }) {
  const { colors } = useTheme()
  const accent = useAccent()
  return (
    <Text numberOfLines={lines} style={{ color, fontSize: size, fontWeight: bold ? '600' : '400' }}>
      {(highlightParts(text, terms) as { text: string; hit: boolean }[]).map((p, i) =>
        p.hit ? <Text key={i} style={{ color: colors.foreground, backgroundColor: accent.from + '40', fontWeight: '700' }}>{p.text}</Text> : p.text)}
    </Text>
  )
}

const Result = memo(function Result({ result, terms, onOpen }: { result: SearchResult; terms: string[]; onOpen: (r: SearchResult) => void }) {
  const { colors, radius } = useTheme()
  const details = detailsOf(result).join(' · ')
  return (
    <PressableScale scaleTo={0.985} accessibilityRole="link" accessibilityLabel={labelOf(result)} onPress={() => onOpen(result)}
      style={{ flexDirection: 'row', gap: 12, minHeight: 56, padding: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}>
      <IconTile name={MODULES.find((m) => m.slug === result.module)?.icon ?? 'search-outline'} size={36} module={moduleForSegment(result.module)} />
      <View style={{ flex: 1, gap: 3 }}>
        <Marked text={result.title} terms={terms} size={16} color={colors.foreground} bold lines={2} />
        {result.snippet ? <Marked text={result.snippet} terms={terms} size={13} color={colors.mutedForeground} lines={2} /> : null}
        {details ? <Txt variant="small" muted>{details}</Txt> : null}
      </View>
    </PressableScale>
  )
})

const Loading = () => (
  <View accessible accessibilityRole="progressbar" accessibilityLabel="Searching" style={{ gap: 10 }}>
    {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={72} radius={14} />)}
  </View>
)

function Recent({ list, onPick, onForget, onClear }: { list: string[]; onPick: (q: string) => void; onForget: (q: string) => void; onClear: () => void }) {
  const { colors } = useTheme()
  if (!list.length) return <EmptyState icon="search-outline" title="Search all of LifeTrack" description="Type a word to look through your tasks, notes, goals, habits, expenses, workouts, study sessions, events and more." />
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 17, fontWeight: '600' }}>Recent searches</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches" onPress={onClear} style={{ minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' }}>
          <Text style={{ color: colors.secondary }}>Clear</Text>
        </Pressable>
      </View>
      {list.map((q) => (
        <View key={q} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Search for ${q}`} onPress={() => onPick(q)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
            <Ionicons name="time-outline" size={18} color={colors.mutedForeground} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: 16 }}>{q}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${q} from recent searches`} onPress={() => onForget(q)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={18} color={colors.mutedForeground} />
          </Pressable>
        </View>
      ))}
    </View>
  )
}

export function SearchScreen() {
  const { colors, radius } = useTheme()
  const router = useRouter()
  const uid = useAuth().session?.user?.id ?? null
  const security = useContext(SecurityContext)
  const closed: string[] = closedModules(security?.state)
  const input = useRef<InputRef>(null)
  const [text, setText] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => {
    let live = true
    void recentSearches.read(uid).then((list) => { if (live) setRecent(list) })
    return () => { live = false }
  }, [uid])

  const { idle, busy, page, error, submit, retry } = useSearch(text, closed)
  const groups = useMemo(() => groupResults(page?.rows ?? []), [page])
  const search = (q: string) => {
    setText(q)
    submit(q)
    Keyboard.dismiss()
    void recentSearches.remember(uid, q).then(setRecent)
  }
  const open = (r: SearchResult) => {
    Keyboard.dismiss()
    void recentSearches.remember(uid, text).then(setRecent)
    router.push(routeOf(r) as never)
  }

  const waiting = busy && !page?.rows.length
  const showing = !idle && !waiting && !!page?.rows.length
  const count = page ? `${page.total} ${page.total === 1 ? 'result' : 'results'} for “${page.q}”` : ''

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 8 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/more'))} style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="chevron-back" size={24} color={colors.foreground} />
        </Pressable>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingLeft: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2 }}>
          <Ionicons name="search" size={18} color={colors.mutedForeground} />
          <TextInput ref={input} autoFocus value={text} onChangeText={setText} onSubmitEditing={() => { if (text.trim()) search(text.trim()) }}
            accessibilityLabel="Search all records" placeholder="Search everything…" placeholderTextColor={colors.mutedForeground}
            returnKeyType="search" autoCapitalize="none" autoCorrect={false} maxLength={200}
            style={{ flex: 1, minHeight: 48, paddingHorizontal: 10, fontSize: 16, color: colors.foreground }} />
          {text ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => { setText(''); input.current?.focus() }} style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="close-circle" size={18} color={colors.mutedForeground} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <SectionList
        sections={showing ? groups : []}
        keyExtractor={(r) => `${r.kind}:${r.id}`}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ padding: 16, paddingTop: 8, paddingBottom: 40, gap: 10 }}
        style={{ opacity: showing && busy ? 0.6 : 1 }}
        ListHeaderComponent={showing ? <Text testID="search-count" accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontSize: 13 }}>{count}</Text> : undefined}
        renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 17, fontWeight: '600', marginTop: 8 }}>{section.title}</Text>}
        renderItem={({ item }) => <Result result={item} terms={page!.terms} onOpen={open} />}
        ListFooterComponent={showing && page!.total > page!.rows.length ? <Txt variant="small" muted>{`Showing the best ${LIMIT}. Add another word to narrow it down.`}</Txt> : undefined}
        ListEmptyComponent={
          idle ? <Recent list={recent} onPick={search} onForget={(q) => { void recentSearches.forget(uid, q).then(setRecent) }} onClear={() => { void recentSearches.clear(uid).then(setRecent) }} />
          : waiting ? <Loading />
          : (
            <View accessibilityLiveRegion="polite">
              {error?.isNetwork ? <EmptyState icon="cloud-offline-outline" title="You are offline" description="Search needs the internet. Connect and try again." action={{ label: 'Try again', onPress: retry }} />
              : error ? <EmptyState icon="alert-circle-outline" title="The search did not work" description={error.message} action={{ label: 'Try again', onPress: retry }} />
              : <EmptyState icon="search-outline" title="Nothing found" description={`Nothing matches “${page?.q ?? ''}”. Check the spelling, or try a shorter word.`} />}
            </View>
          )}
      />
    </SafeAreaView>
  )
}

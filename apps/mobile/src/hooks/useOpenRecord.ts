import { useCallback, useRef, useState } from 'react'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { SOURCE_BY_KIND } from '@lifetrack/core/globalSearch'
import { isValidDay } from '@lifetrack/utils'
import { showSmartToast } from '../features/smart/SmartToast'
import { recordFromParam } from '../lib/deepLinks'

/** What the screen's own useTables gave. */
interface Loaded { loading: boolean; unconfirmed: boolean; error: Error | null; refetch: () => Promise<unknown> }
/**
 * A kind of record the screen can open: its rows, and what a tap on one in the list does (after going to its tab, day or month). `from` when the rows were
 * loaded apart from the screen's others; `name` for a kind the search does not know.
 */
interface Openable<R> { rows: R[]; open: (row: R) => void; from?: Loaded; name?: string }
/** For a kind with no sheet of its own: go to the day the link names. */
type Place = (date: string | undefined) => void

/**
 * Opens the record a link names (`?open=note:<id>`, made by withRecord) on top of this screen, once. The parameter is cleared as soon as it is dealt with, so
 * closing the sheet, a refresh or a realtime change never opens it again, and the same link works again the next time.
 *
 * Only rows the server has confirmed are opened: an edit form fills itself once and saves every field, so on the copy saved on this phone it would put old
 * values back over a newer change. A record that is not in memory is only called gone after the server has been asked again.
 */
export function useOpenRecord<K extends Record<string, { id: string }>>(screen: Loaded, kinds: { [N in keyof K]: Openable<K[N]> | Place }) {
  const router = useRouter()
  const params = useLocalSearchParams<{ open?: string; date?: string }>()
  const asked = params.open
  const [checked, setChecked] = useState<string>() // the request the server was asked about again
  const record = recordFromParam(asked)
  const kind = record && Object.hasOwn(kinds, record.kind) ? kinds[record.kind] : undefined
  const { loading, unconfirmed, error, refetch } = (typeof kind === 'object' && kind.from) || screen
  const row = typeof kind === 'object' ? kind.rows.find((r) => r.id === record!.id) : undefined

  const step = !asked ? 'nothing'
    : !kind ? 'ignore' // not a record, or not one of this screen's
    : typeof kind === 'function' ? 'open'
    : loading || unconfirmed ? 'wait'
    : row ? 'open'
    : error ? 'wait' // the screen shows it, with its own Try again
    : checked === asked ? 'gone' : 'check' // the rows in memory may be older than the link

  const take = useRef(() => {})
  take.current = () => {
    if (step === 'nothing') { setChecked(undefined); return } // the same link later on is a new question
    if (step === 'wait') return
    if (step === 'check') { void refetch().catch(() => {}).then(() => setChecked(asked)); return }
    router.setParams({ open: undefined } as never)
    const name = (typeof kind === 'object' && kind.name) || (SOURCE_BY_KIND[record?.kind ?? '']?.label ?? 'record').toLowerCase()
    if (typeof kind === 'function') kind(isValidDay(params.date) ? params.date : undefined)
    else if (row) kind!.open(row)
    else if (step === 'gone') showSmartToast({ title: `That ${name} no longer exists`, description: 'It may have been deleted.' })
  }
  // Only while this screen is the one in front: a sheet must not come up over another screen, and setParams writes to the one in front.
  useFocusEffect(useCallback(() => { take.current() }, [asked, step, checked])) // eslint-disable-line react-hooks/exhaustive-deps -- `take` is read when it runs; these are what makes it run
}

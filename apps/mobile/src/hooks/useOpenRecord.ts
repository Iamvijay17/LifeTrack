import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { SOURCE_BY_KIND } from '@lifetrack/core/globalSearch'
import { isValidDay } from '@lifetrack/utils'
import { savedCopy } from '../data/savedCopyDevice'
import { showSmartToast } from '../features/smart/SmartToast'
import { recordFromParam } from '../lib/deepLinks'

/** What the screen's own useTables gave. */
interface Loaded { loading: boolean; unconfirmed: boolean; error: Error | null; refetch: () => Promise<unknown> }
/** A kind of record the screen can open: its rows, and what a tap on one in the list does (after going to its tab, day or month). */
interface Openable { rows: any[]; open: (row: any) => void }
/** For a kind with no sheet of its own: go to the day the link names. */
type Place = (date: string | undefined) => void

/**
 * Opens the record a link names (`?open=note:<id>`, made by withRecord) on top of this screen, once. The parameter is cleared as soon as it is dealt with, so
 * closing the sheet, a refresh or a realtime change never opens it again, and the same link works again the next time.
 *
 * Rows saved on this phone are good enough to open. A record that is not among them is only called gone after the server has been asked.
 */
export function useOpenRecord({ loading, unconfirmed, error, refetch }: Loaded, kinds: Record<string, Openable | Place>) {
  const router = useRouter()
  const params = useLocalSearchParams<{ open?: string; date?: string }>()
  const asked = params.open
  const offline = useSyncExternalStore(savedCopy.subscribe, savedCopy.offlineSince) !== null
  const [checked, setChecked] = useState<string>() // the request the server was asked about again
  const record = recordFromParam(asked)
  const kind = record && Object.hasOwn(kinds, record.kind) ? kinds[record.kind] : undefined
  const row = typeof kind === 'object' ? kind.rows.find((r) => r.id === record!.id) : undefined

  const step = !asked ? 'nothing'
    : !kind ? 'ignore' // not a record, or not one of this screen's
    : row || typeof kind === 'function' ? 'open'
    : loading || error ? 'wait' // the screen shows that itself, with its own Try again
    : unconfirmed ? (offline ? 'offline' : 'wait')
    : checked === asked ? 'gone' : 'check' // the rows in memory may be older than the link

  const take = useRef(() => {})
  take.current = () => {
    if (step === 'nothing') { setChecked(undefined); return } // the same link later on is a new question
    if (step === 'wait') return
    if (step === 'check') { void refetch().catch(() => {}).then(() => setChecked(asked)); return }
    router.setParams({ open: undefined } as never)
    const name = (SOURCE_BY_KIND[record?.kind ?? '']?.label ?? 'record').toLowerCase()
    if (typeof kind === 'function') kind(isValidDay(params.date) ? params.date : undefined)
    else if (row) kind!.open(row)
    else if (step === 'gone') showSmartToast({ title: `That ${name} no longer exists`, description: 'It may have been deleted.' })
    else if (step === 'offline') showSmartToast({ title: `That ${name} is not saved on this phone`, description: 'Connect to the internet to open it.' })
  }
  // Only while this screen is the one in front: a sheet must not come up over another screen, and setParams writes to the one in front.
  useFocusEffect(useCallback(() => { take.current() }, [asked, step, checked])) // eslint-disable-line react-hooks/exhaustive-deps
}

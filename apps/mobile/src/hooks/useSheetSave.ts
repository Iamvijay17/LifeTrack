import { useEffect, useRef } from 'react'
import { uid } from '@lifetrack/utils'
import { useAction } from './useAction'

/**
 * The Save of a form in a sheet: once it is stored `save` answers true (or what `onClose` wants to know), and the sheet closes. A slow save can end after
 * the person has closed the sheet and opened the next one. That one stays open, with what is being typed.
 * `open`: whether the sheet is open, or what it is showing. `save` is given:
 *  · the id for a new record, the same one for as long as the sheet is open: saving again after a lost answer does not add a second record (see api.addRow);
 *  · `still()`, whether the sheet it began in is still open: a message for that sheet is seen by nobody otherwise, or is shown in the next one.
 */
export function useSheetSave<T, A extends unknown[]>(open: unknown, onClose: (saved: T) => void, save: (newId: string, still: () => boolean, ...args: A) => Promise<T | undefined>, opts?: { errorTitle?: string }) {
  const turn = useRef('') // another one each time the sheet opens or closes, and none once it is gone
  useEffect(() => { turn.current = uid(); return () => { turn.current = '' } }, [open])
  return useAction(async (...args: A) => {
    const mine = turn.current
    const still = () => turn.current === mine
    const saved = await save(mine, still, ...args)
    if (saved !== undefined && still()) onClose(saved)
  }, opts)
}

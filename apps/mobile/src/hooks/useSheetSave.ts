import { useEffect, useRef } from 'react'
import { uid } from '@lifetrack/utils'
import { useAction } from './useAction'

/**
 * The Save of a form in a sheet: `save` answers true once it is stored, and the sheet closes. A slow save can end after the person has closed the sheet and
 * opened it for the next record. That one stays open, with what is being typed. `save` is given the id for a new record: the same one for as long as the
 * sheet is open, so that saving again after a lost answer does not add a second record (see api.addRow).
 */
export function useSheetSave(visible: boolean, onClose: () => void, save: (newId: string) => Promise<true | undefined>) {
  const turn = useRef('') // another one each time the sheet opens or closes
  useEffect(() => { turn.current = uid() }, [visible])
  return useAction(async () => {
    const mine = turn.current
    if (await save(mine) && turn.current === mine) onClose()
  })
}

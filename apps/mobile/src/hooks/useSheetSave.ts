import { useEffect, useRef } from 'react'
import { useAction } from './useAction'

/**
 * The Save of a form in a sheet: `save` answers true once it is stored, and the sheet closes. A slow save can end after the person has closed the sheet and
 * opened it for the next record. That one stays open, with what is being typed.
 */
export function useSheetSave(visible: boolean, onClose: () => void, save: () => Promise<true | undefined>) {
  const turn = useRef(0) // another one each time the sheet opens or closes
  useEffect(() => { turn.current++ }, [visible])
  return useAction(async () => {
    const mine = turn.current
    if (await save() && turn.current === mine) onClose()
  })
}

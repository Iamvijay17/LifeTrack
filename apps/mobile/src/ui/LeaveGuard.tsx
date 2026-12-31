import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from 'react'
import { usePreventRemove } from 'expo-router'
import { confirmDiscard } from './confirm'

const Tell = createContext<(form: string, unsaved: boolean) => void>(() => {})

/**
 * Around a page whose forms are part of the page itself, not in a sheet: Back takes the page away with what was typed into them, so it asks first while one
 * of them holds something that is not saved. One guard for the page, because each one would ask its own question. What the forms hold: `useUnsaved`.
 */
export function AsksBeforeLeaving({ children }: { children: ReactNode }) {
  const [unsaved, setUnsaved] = useState<string[]>([])
  const tell = useCallback((form: string, is: boolean) => setUnsaved((all) => (all.includes(form) === is ? all : is ? [...all, form] : all.filter((f) => f !== form))), [])
  usePreventRemove(unsaved.length > 0, async ({ repeat }) => {
    if (!(await confirmDiscard())) return
    setUnsaved([])
    repeat()
  })
  return <Tell.Provider value={tell}>{children}</Tell.Provider>
}

/** In a form on such a page: whether it holds something that is not saved. */
export function useUnsaved(unsaved: boolean) {
  const form = useId(), tell = useContext(Tell)
  useEffect(() => {
    tell(form, unsaved)
    return () => tell(form, false)
  }, [tell, form, unsaved])
}

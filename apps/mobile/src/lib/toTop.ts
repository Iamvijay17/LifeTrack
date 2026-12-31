import { useEffect, useRef, type ComponentRef } from 'react'
import type { ScrollView } from 'react-native'

const tabs = new Map<string, () => void>()
/** What a ref on a ScrollView holds. */
export type ScrollPage = ComponentRef<typeof ScrollView>
type Scrollable = { scrollTo?: (to: { y: number; animated: boolean }) => void; getScrollResponder?: () => unknown }

/** A tap on the tab that is open already brings its page back to the top, as Android and iOS apps do. */
export const pageToTop = (tab: string) => tabs.get(tab)?.()

/** The ref for the list or scroll view that is the page of this tab. */
export function useToTop<T = ScrollPage>(tab: string) {
  const ref = useRef<T | null>(null)
  useEffect(() => {
    const up = () => {
      const list = ref.current as Scrollable | null
      const view = (list?.getScrollResponder?.() ?? list) as Scrollable | null // a SectionList scrolls through the view inside it
      view?.scrollTo?.({ y: 0, animated: true })
    }
    tabs.set(tab, up)
    return () => { if (tabs.get(tab) === up) tabs.delete(tab) }
  }, [tab])
  return ref
}

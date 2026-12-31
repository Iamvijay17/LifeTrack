import { useEffect, useRef, type ComponentRef, type RefObject } from 'react'
import type { ScrollView, View } from 'react-native'

const tabs = new Map<string, () => void>()
/** What a ref on a ScrollView holds. */
export type ScrollPage = ComponentRef<typeof ScrollView>
/** And one on a View. */
export type Box = ComponentRef<typeof View>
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

/** A part of a page that a button elsewhere on it scrolls to: `<View ref={part.ref} collapsable={false}>` and `part.show()`. */
export function usePagePart(page: RefObject<ScrollPage | null>) {
  const ref = useRef<Box>(null)
  const show = () => {
    const inside = page.current?.getInnerViewRef()
    if (inside) ref.current?.measureLayout(inside, (_x, y) => page.current?.scrollTo({ y: Math.max(0, y - 12), animated: true }))
  }
  return { ref, show }
}

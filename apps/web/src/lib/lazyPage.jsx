import { createContext, useContext, useEffect, useState } from 'react'

/** What is shown while a page's code is on its way. The app's frame gives its own (the page's name inside the frame). */
export const PageFallback = createContext(null)

/**
 * A page that is downloaded when it is first shown. Like React's lazy() with <Suspense>, but without its brake: once Suspense has shown a fallback, React
 * holds back whatever comes next for up to half a second, although the code is there. Opening the app went through that twice, once for the frame and once
 * for the page. Here a page that has been downloaded (`preload`) is shown at once, with no loader before it, and any other as soon as it arrives.
 * A failed download goes to the error boundary around the page, which loads the app again: asking for the same file once more is not enough in Chrome,
 * which remembers a failed import() until then.
 */
export function lazyPage(load) {
  let Loaded = null
  let loading = null
  const preload = () =>
    (loading ??= load().then(
      (m) => {
        Loaded = m.default
      },
      (error) => {
        loading = null
        throw error
      },
    ))
  function Page(props) {
    const [Component, setComponent] = useState(() => Loaded)
    const fallback = useContext(PageFallback)
    useEffect(() => {
      if (Component) return
      let alive = true
      preload().then(
        () => alive && setComponent(() => Loaded),
        (error) =>
          alive &&
          setComponent(() => {
            throw error
          }),
      )
      return () => {
        alive = false
      }
    }, [Component])
    return Component ? <Component {...props} /> : fallback
  }
  Page.preload = preload
  return Page
}

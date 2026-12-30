import { useEffect, useState } from 'react'
import { quietly } from './chunkReload'

/**
 * A file that is downloaded on demand, and the components in it: a page, the charts of a page, its forms.
 *
 *   const forms = lazyFile(() => import('./forms'))
 *   const Journal = forms.part('Journal', <PageSkeleton variant="text" />)   // the second argument (or what it returns) holds its place until it is here
 *   const NoteDialog = forms.dialog('NoteDialog')
 *
 * Like React's lazy() with <Suspense>, but without its brake: once Suspense has shown a fallback, React holds back whatever comes next for up to half a
 * second, although the code is there. Here a component whose file has arrived is shown at once, with nothing before it.
 * A failed download goes to the error boundary around the component, which loads the app again: asking for the same file once more is not enough in Chrome,
 * which remembers a failed import() until then.
 */
export function lazyFile(load) {
  let file = null
  let loading = null
  const preload = () =>
    (loading ??= load().then(
      (m) => {
        file = m
      },
      (error) => {
        loading = null
        throw error
      },
    ))
  /** For what is not on screen yet. A failed download is reported when the component is shown. */
  const prefetch = () => {
    quietly(preload).catch(() => {})
  }

  const part = (name, fallback = null) =>
    function LazyPart(props) {
      const [ready, setReady] = useState(file !== null)
      useEffect(() => {
        if (ready) return
        let alive = true
        preload().then(
          () => alive && setReady(true),
          (error) =>
            alive &&
            setReady(() => {
              throw error
            }),
        )
        return () => {
          alive = false
        }
      }, [ready])
      if (!ready) return typeof fallback === 'function' ? fallback(props) : fallback
      const Part = file[name]
      return <Part {...props} />
    }

  /** The page does not wait for its dialogs. They are fetched as soon as it is up, so normally the first tap finds them there. */
  const dialog = (name) => {
    const Dialog = part(name)
    return function LazyDialog(props) {
      const { open = true } = props // a dialog that is only rendered while it is open has no such prop
      const [used, setUsed] = useState(open)
      if (open && !used) setUsed(true) // it stays once opened, so that it can close with its animation
      useEffect(prefetch, [])
      return used ? <Dialog {...props} /> : null
    }
  }

  return { preload, prefetch, part, dialog }
}

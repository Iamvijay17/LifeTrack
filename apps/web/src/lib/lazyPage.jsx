import { createContext, useContext } from 'react'
import { lazyFile } from './lazyFile'

/** What is shown while a page's code is on its way. The app's frame gives its own (the page's name inside the frame). */
export const PageFallback = createContext(null)
const Fallback = () => useContext(PageFallback)

/**
 * A page that is downloaded when it is first shown, or before that with `preload`. Opening the app needs two such files, the frame and the page, which is why
 * the half second that React's <Suspense> can add (see lazyFile) mattered here first.
 */
export function lazyPage(load) {
  const file = lazyFile(load)
  return Object.assign(file.part('default', <Fallback />), { preload: file.preload })
}

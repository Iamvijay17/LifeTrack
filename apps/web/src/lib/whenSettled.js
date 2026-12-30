const AFTER_LOAD_MS = 4000

/** Runs `fn` a few seconds after the page has loaded: when the first screen is up, also on a slow phone. */
export function whenSettled(fn) {
  const wait = () => setTimeout(fn, AFTER_LOAD_MS)
  if (document.readyState === 'complete') wait()
  else window.addEventListener('load', wait, { once: true })
}

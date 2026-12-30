import { useLocation, useNavigationType } from 'react-router-dom'

/**
 * The address the person was at, when the page they are on only gave itself a new one: a new workflow gets its id with the first save, and says so with
 * `nav(newAddress, { replace: true, state: { samePageAs: oldAddress } })`. Nothing when they came here any other way: the note stays with the address in the
 * history, so Back and Forward find it there again.
 */
export function useSamePageAs() {
  const { state } = useLocation()
  return useNavigationType() === 'REPLACE' ? state?.samePageAs : undefined
}

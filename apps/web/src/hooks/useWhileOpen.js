import { useState } from 'react'

/** `value` as it was when `open` became true, for as long as it is open: a dialog for "this month" stays with its month when the month ends. */
export function useWhileOpen(open, value) {
  const [held, setHeld] = useState(value)
  if (!open && held !== value) setHeld(value)
  return open ? held : value
}

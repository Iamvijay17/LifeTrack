import { useState } from 'react'
import { justTicked } from '@/lib/tickFx'

/** Text that gets struck through, drawn left to right, once `done`. `tickId` matches the CheckButton that finishes it. */
export function Strike({ done, tickId, children }) {
  const [fresh] = useState(() => done && justTicked(tickId))
  return (
    <span className="lt-strike" data-done={!!done} data-fresh={fresh || undefined}>
      {children}
    </span>
  )
}

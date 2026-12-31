import { createContext } from 'react'
import type { SecurityValue } from './SecurityProvider'

/** What the provider says, for parts that only want to know whether there is a lock and should not bring along all that the provider needs. Null outside it. */
export const SecurityContext = createContext<SecurityValue | null>(null)

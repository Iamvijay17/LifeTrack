import { createContext } from 'react'

/**
 * Inside <FreshOnly.Provider value> a table counts as loading until the server has answered, even while its saved copy is on screen elsewhere. For everything
 * that acts by itself (posting bills, firing reminders, importing, choosing banners): yesterday's rows are fine to look at, not to act on.
 */
export const FreshOnly = createContext(false)

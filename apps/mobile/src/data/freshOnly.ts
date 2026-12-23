import { createContext } from 'react'

/**
 * Whether a table counts as loading until the server has answered, even when a copy of it is saved on this phone. True everywhere unless a screen opts out,
 * and only Home does. An edit form fills itself once, when it opens, and saves every field: opened on a saved copy it would put yesterday's values back over
 * a change made on another device since. So a screen may opt out only if nothing on it opens a form on a stored row. Whatever acts by itself never does.
 */
export const FreshOnly = createContext(true)

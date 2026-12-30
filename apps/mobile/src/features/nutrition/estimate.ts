import { ESTIMATE_BASIS } from '@lifetrack/constants/foods'
import type { CatalogFood } from '../../lib/coreTypes'

/** How firm a built-in food's numbers are, in words. Nothing for the user's own foods. */
export const estimateOf = ({ basis }: CatalogFood) => (basis === 'user' ? undefined : ESTIMATE_BASIS[basis])

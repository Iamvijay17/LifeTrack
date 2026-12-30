// The domain operations of the life map (see api.js).
import { createLifeMapApi } from '@lifetrack/data/lifeMap'
import * as store from '@/hooks/store'

export const { saveMapPosition, saveMapPositions, linkNodes, reverseLink } = createLifeMapApi(store)

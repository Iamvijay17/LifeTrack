// The domain operations of smart recovery (see api.js).
import { createRecoveryApi } from '@lifetrack/data/recovery'
import * as store from '@/hooks/store'

export const { applyReschedules, undoReschedules, dismissRecovery } = createRecoveryApi(store)

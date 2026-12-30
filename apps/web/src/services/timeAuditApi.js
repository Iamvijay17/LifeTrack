// The domain operations of the time audit (see api.js).
import { createTimeAuditApi } from '@lifetrack/data/timeAudit'
import * as store from '@/hooks/store'

export const { saveTimeEntry, startTimer, stopTimer, saveCategory, archiveCategory, deleteCategory } = createTimeAuditApi(store)

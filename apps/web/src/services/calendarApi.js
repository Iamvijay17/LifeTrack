// The calendar's domain operations (see api.js).
import { createCalendarApi } from '@lifetrack/data/calendar'
import * as store from '@/hooks/store'
import { addRow, raiseNotification } from './api'

export const { createCalendarEvent, saveCalendarEvent, deleteCalendarEvent, applyCalendarChange, raiseCalendarAlert } = createCalendarApi(
  store,
  {
    addRow,
    raiseNotification,
  },
)

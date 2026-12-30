// The automation part of the domain operations (see api.js), in a module of its own so that only the automation pages and the background runner download it.
import { createAutomationApi } from '@lifetrack/data/automation'
import * as store from '@/hooks/store'
import { raiseNotification, setTaskStatus } from './api'

export const { saveWorkflow, setWorkflowEnabled, setAutomationsPaused, runAutomations, retryExecution } = createAutomationApi(store, {
  raiseNotification,
  setTaskStatus,
})

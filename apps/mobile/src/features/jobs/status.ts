import { JOB_STATUSES, STATUS_LABEL } from '@lifetrack/core/jobs'
import type { RowOf } from '../../data/rows'

export type JobStatus = RowOf<'job_applications'>['status']
/** The pipeline in its order, and what each step is called. */
export const STATUSES = JOB_STATUSES as JobStatus[]
export const JOB_LABEL: Record<string, string> = STATUS_LABEL

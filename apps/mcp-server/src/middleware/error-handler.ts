// What a client is told when something fails. A ToolError is written for the person and passed on as it is; everything else becomes one of a few safe
// sentences, and the details stay in the server log.
import { AppError } from '@lifetrack/data/errors'

export class ToolError extends Error {
  readonly code: string
  /** 'denied' for refusals (permission, lock), 'error' for failures. */
  readonly kind: 'denied' | 'error'
  constructor(message: string, code = 'invalid_input', kind: 'denied' | 'error' = 'error') {
    super(message)
    this.name = 'ToolError'
    this.code = code
    this.kind = kind
  }
}

export interface SafeError {
  message: string
  code: string
  status: 'denied' | 'error'
}

// Database codes whose AppError message is already a sentence for the person (packages/data/src/errors.js).
const PASS = new Set(['23505', '23503', '23514', '23P01', '23502', 'PGRST116'])

export function toSafeError(error: unknown): SafeError {
  if (error instanceof ToolError) return { message: error.message, code: error.code, status: error.kind }
  const name = (error as { name?: string })?.name
  if (name === 'TimeoutError' || name === 'AbortError') {
    return { message: 'LifeTrack took too long to answer. Nothing may have been saved: check before trying again.', code: 'timeout', status: 'error' }
  }
  if (error instanceof AppError) {
    const code = String(error.code ?? '')
    if (code === '42501') return { message: 'LifeTrack refused this. The module may be locked in the app.', code: 'forbidden', status: 'denied' }
    if (PASS.has(code)) return { message: error.message, code, status: 'error' }
    // AppErrors raised by the shared code itself (not from the database) carry no code and are written for people.
    if (!code && !error.cause && !error.isNetwork) return { message: error.message, code: 'rejected', status: 'error' }
    return { message: 'LifeTrack could not complete this request. Try again in a moment.', code: code.slice(0, 40) || 'database', status: 'error' }
  }
  return { message: 'Something went wrong in the LifeTrack MCP server.', code: 'internal', status: 'error' }
}

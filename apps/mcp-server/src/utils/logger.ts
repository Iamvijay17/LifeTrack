// Structured logs on stderr, one JSON object per line. Nothing secret may reach them: fields with telling names are dropped and anything that looks like a
// token is masked inside every string, so a careless `log.error('...', { error })` cannot leak a credential.
const SECRET_KEY = /(token|secret|authorization|password|passphrase|cookie|apikey|api_key|private|verifier|challenge|^code$|_code$|jwt)/i
const SECRET_VALUE = /(lt_mcp_[a-z]+_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*|sb_secret_[A-Za-z0-9_-]+|Bearer\s+[A-Za-z0-9._~+/=-]+)/g

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.replace(SECRET_VALUE, '[redacted]').slice(0, 2000)
  if (value == null || typeof value !== 'object') return value
  if (depth > 4) return '[deep]'
  if (value instanceof Error) {
    return { name: value.name, message: redact(value.message, depth + 1), code: (value as { code?: unknown }).code, stack: redact(value.stack, depth + 1) }
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) && typeof v === 'string' && k !== 'error_code' ? '[redacted]' : redact(v, depth + 1)]),
  )
}

export type Level = 'debug' | 'info' | 'warn' | 'error'
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }

export function createLogger(level: Level = 'info', write: (line: string) => void = (line) => process.stderr.write(line + '\n')) {
  const log = (at: Level, message: string, fields: Record<string, unknown> = {}) => {
    if (ORDER[at] < ORDER[level]) return
    write(JSON.stringify({ time: new Date().toISOString(), level: at, message, ...(redact(fields) as Record<string, unknown>) }))
  }
  return {
    debug: (message: string, fields?: Record<string, unknown>) => log('debug', message, fields),
    info: (message: string, fields?: Record<string, unknown>) => log('info', message, fields),
    warn: (message: string, fields?: Record<string, unknown>) => log('warn', message, fields),
    error: (message: string, fields?: Record<string, unknown>) => log('error', message, fields),
  }
}
export type Logger = ReturnType<typeof createLogger>

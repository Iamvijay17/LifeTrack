// Start the MCP server: check the configuration, listen, and report in to the database so the app can show that it is running.
import { loadConfig } from './config/env'
import { createApp } from './server'
import { serve } from './http/node'
import { createLogger } from './utils/logger'
import { VERSION } from './version'

const HEARTBEAT_MS = 60_000

let config
try {
  config = loadConfig()
} catch (error) {
  process.stderr.write((error as Error).message + '\n')
  process.exit(1)
}

const logger = createLogger(config.logLevel)
const app = createApp(config, { logger })
const server = serve(app, config, logger)

// The status row is shared by everyone on the project, so a server on someone's own computer must not announce itself on a hosted project.
const loopback = (url: string) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
const announce = !loopback(config.publicUrl) || loopback(config.supabaseUrl)
if (!announce) logger.warn('not reporting status: this server is on a local address but the database is not')

const beat = () =>
  app.store.heartbeat(config.publicUrl, VERSION).catch((error) =>
    logger.error('cannot reach the database: check SUPABASE_URL, the keys, and that migration 0040_mcp_server.sql has run', { error }),
  )
let heartbeat: NodeJS.Timeout

server.listen(config.port, config.host, () => {
  logger.info('LifeTrack MCP server listening', { host: config.host, port: config.port, endpoint: config.resource, version: VERSION })
  if (!announce) return
  void beat()
  heartbeat = setInterval(beat, HEARTBEAT_MS)
  heartbeat.unref()
})

const stop = (signal: string) => {
  logger.info('stopping', { signal })
  clearInterval(heartbeat)
  server.close(() => process.exit(0))
  void app.close()
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGINT', () => stop('SIGINT'))
process.on('SIGTERM', () => stop('SIGTERM'))

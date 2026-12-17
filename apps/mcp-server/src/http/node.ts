// node:http in front of the web-standard app: address of the caller, time limits and streaming the answer back.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { App } from '../server'
import type { Config } from '../config/env'
import type { Logger } from '../utils/logger'

/** The caller's address. A forwarded header is believed only when the server is configured to be behind a proxy, and only its last (proxy-added) entry. */
export function clientIp(req: Pick<IncomingMessage, 'headers' | 'socket'>, trustProxy: boolean): string {
  if (trustProxy) {
    const last = String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim()
    if (last) return last
  }
  return req.socket.remoteAddress ?? 'unknown'
}

function toRequest(req: IncomingMessage, config: Config, signal: AbortSignal): Request {
  const headers = new Headers()
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (!req.rawHeaders[i].startsWith(':')) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1])
  }
  const host = req.headers.host ?? new URL(config.publicUrl).host
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
  // The path is appended to a fixed origin, so a path like "//evil.example" stays a path.
  return new Request(new URL(`http://${host}${req.url?.startsWith('/') ? req.url : '/'}`), {
    method: req.method,
    headers,
    signal,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream, duplex: 'half' } : {}),
  } as RequestInit)
}

export function serve(app: App, config: Config, logger: Logger) {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    try {
      const response = await app.fetch(toRequest(req, config, abort.signal), { ip: clientIp(req, config.trustProxy) })
      res.writeHead(response.status, Object.fromEntries(response.headers))
      if (!response.body) return void res.end()
      await pipeline(Readable.fromWeb(response.body as never), res)
    } catch (error) {
      if (abort.signal.aborted) return
      logger.warn('connection error', { error })
      if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'bad_request' }))
    }
  })
  server.requestTimeout = config.requestTimeoutMs + 10_000
  server.headersTimeout = 10_000
  server.maxHeadersCount = 100
  return server
}

// POSTs to an address the caller has ALREADY CHECKED. fetch() looks the host name up again when it connects, so a name that answers with a public address for
// the check and an internal one a moment later (DNS rebinding) got through. Here the TCP connection goes to a checked IP, and the host name is used only for
// TLS (SNI and the certificate check) and the Host header. HTTP/1.1, only the status line is read, redirects are just a status (never followed).
// The sockets are injected: Deno.connect / Deno.startTls in the Edge Function, Node's in the tests (packages/core/tests/webhook-dispatch.test.js).

const MAX_HEAD = 16 * 1024 // a receiver that has not sent a final status by now is not speaking to us in good faith

const close = (conn) => {
  try { conn?.close() } catch { /* already closed */ }
}
const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' })

/**
 * @param url the full https:// (or, in development, http://) address
 * @param init { addresses: checked IPs, tried in order until one connects; headers; body: string; signal? }
 * @param net { connect({hostname, port}) → conn, startTls(conn, {hostname}) → conn }, conn = { read(buf) → n | null, write(bytes) → n, close() }
 * @returns { status }
 */
export async function pinnedPost(url, { addresses, headers, body, signal }, net) {
  const u = new URL(url)
  const secure = u.protocol === 'https:'
  const port = Number(u.port) || (secure ? 443 : 80)
  const enc = new TextEncoder()
  const payload = enc.encode(body)
  const lines = [`POST ${u.pathname}${u.search} HTTP/1.1`, `Host: ${u.host}`]
  for (const [name, value] of Object.entries(headers)) {
    if (/[\r\n]/.test(`${name}${value}`)) throw new Error('invalid header')
    lines.push(`${name}: ${value}`)
  }
  lines.push(`Content-Length: ${payload.length}`, 'Connection: close', '', '')

  if (signal?.aborted) throw aborted()
  let conn = null
  let onAbort
  const stopped = new Promise((_, reject) => {
    onAbort = () => { close(conn); reject(aborted()) }
    signal?.addEventListener('abort', onAbort)
  })
  stopped.catch(() => {})
  const wait = (p) => Promise.race([p, stopped])
  // A connection that only arrives after the timeout is closed, not leaked.
  const open = (p) => wait(p.then((c) => { if (signal?.aborted) close(c); return c }))

  try {
    let failure = new Error('no address')
    for (const address of addresses) {
      try {
        conn = await open(net.connect({ hostname: address, port }))
        if (secure) conn = await open(net.startTls(conn, { hostname: u.hostname.replace(/\.$/, '') }))
        failure = null
        break
      } catch (e) {
        close(conn)
        conn = null
        if (signal?.aborted) throw aborted()
        failure = e // nothing has been sent yet, so the next address is safe to try
      }
    }
    if (failure) throw failure

    const head = enc.encode(lines.join('\r\n'))
    const request = new Uint8Array(head.length + payload.length)
    request.set(head)
    request.set(payload, head.length)
    for (let sent = 0; sent < request.length; ) sent += await wait(conn.write(request.subarray(sent)))

    const dec = new TextDecoder()
    const chunk = new Uint8Array(1024)
    let text = ''
    let seen = 0
    for (;;) {
      const n = await wait(conn.read(chunk))
      if (n === null) throw new Error('closed before a response')
      seen += n
      text += dec.decode(chunk.subarray(0, n), { stream: true })
      for (let m; (m = /^HTTP\/1\.[01] (\d{3})[^\r\n]*\r\n/.exec(text)); ) {
        if (Number(m[1]) >= 200) return { status: Number(m[1]) }
        const end = text.indexOf('\r\n\r\n') // an interim 1xx answer: the real one follows
        if (end < 0) break
        text = text.slice(end + 4)
      }
      if ((text.includes('\r\n') && !text.startsWith('HTTP/1.')) || seen > MAX_HEAD) throw new Error('not an HTTP response')
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    close(conn)
  }
}

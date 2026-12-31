// The way from the emulator to the local Supabase, as long as a real one: everything that passes is held back for a while. It runs in a thread of its own,
// because the checks wait for adb and would hold it up. It also notes what the app asks for, and when.
import { createServer, connect } from 'node:net'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'

/** `port` on this machine leads to `to`. `delay(ms)`: how long there and back takes from now on. `asked()`: what was asked for since the last time: [{ at, what }]. */
export async function slowLine(port, to) {
  const worker = new Worker(new URL(import.meta.url), { workerData: { port, to } })
  const answer = () => new Promise((done, failed) => { worker.once('message', done); worker.once('error', failed) })
  await answer()
  const tell = async (message) => { const got = answer(); worker.postMessage(message); return got }
  return { delay: (ms) => tell({ delay: ms }), asked: () => tell({ asked: true }), end: () => worker.terminate() }
}

if (!isMainThread) {
  let there = 0 // one way
  let asked = []
  /** Passes on what comes, in its order, `wait` later (the first time a little more). */
  const pass = (from, to, first, seen) => {
    let last = 0
    let extra = first()
    from.on('data', (bytes) => {
      seen?.(bytes)
      last = Math.max(last, Date.now() + there + extra)
      extra = 0
      setTimeout(() => { if (!to.destroyed) to.write(bytes) }, last - Date.now())
    })
    from.on('close', () => setTimeout(() => to.destroy(), Math.max(0, last - Date.now()) + 5))
    from.on('error', () => {})
  }
  const server = createServer({ noDelay: true }, (phone) => {
    const real = connect({ port: workerData.to, host: '127.0.0.1', noDelay: true })
    // A new connection over https goes there and back twice (TCP, TLS 1.3) before the first question can be asked. The local Supabase has no https.
    pass(phone, real, () => there * 4, (bytes) => {
      const line = /^([A-Z]+) (\S+) HTTP\/1/.exec(bytes.toString('latin1', 0, 300))
      if (line) asked.push({ at: Date.now(), what: `${line[1]} ${line[2].split('?')[0]}` })
    })
    pass(real, phone, () => 0, (bytes) => {
      const line = /^HTTP\/1.1 (\d+)/.exec(bytes.toString('latin1', 0, 40)) // TEMPORARY
      if (line) asked.push({ at: Date.now(), what: `   answered ${line[1]}` })
    })
  })
  server.listen(workerData.port, '127.0.0.1', () => parentPort.postMessage('ready'))
  parentPort.on('message', (m) => {
    if (m.asked) { parentPort.postMessage(asked); asked = []; return }
    there = m.delay / 2
    parentPort.postMessage('ok')
  })
}

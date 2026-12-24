import { webcrypto } from 'node:crypto'
import { vi } from 'vitest'
import type { Cipher } from '../src/data/savedCopy'
import { createWaitingDisk } from '../src/data/waiting'

const { subtle } = webcrypto
const enc = (s: string) => new TextEncoder().encode(s)
async function cipherOf(raw: Uint8Array): Promise<Cipher> {
  const key = await subtle.importKey('raw', raw as never, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return {
    async seal(text, boundTo) {
      const iv = webcrypto.getRandomValues(new Uint8Array(12))
      return new Uint8Array([...iv, ...new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(boundTo) }, key, enc(text)))])
    },
    async open(bytes, boundTo) {
      return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc(boundTo) }, key, bytes.slice(12)))
    },
  }
}
/** Not secret, but done without leaving the event loop, for tests that move the clock themselves. */
const plainOf = (raw: Uint8Array): Cipher => {
  const head = (boundTo: string) => `${raw.join()}|${boundTo}|`
  return {
    seal: async (text, boundTo) => enc(head(boundTo) + text),
    async open(bytes, boundTo) {
      const text = new TextDecoder().decode(bytes)
      if (!text.startsWith(head(boundTo))) throw new Error('not for this key')
      return text.slice(head(boundTo).length)
    },
  }
}

/** A phone: files and a key store that outlive the app. `open()` is the app being started on it. */
export function phone({ plain = false } = {}) {
  const disk = new Map<string, Uint8Array>() // "<account>/<name>"
  const keys = new Map<string, Uint8Array>()
  const cipher = async (raw: Uint8Array) => (plain ? plainOf(raw) : cipherOf(raw))
  const state = { vaultFails: false, closedBefore: '' as '' | 'move' | 'put' }
  const files = {
    list: async (u: string) => [...disk.keys()].filter((k) => k.startsWith(`${u}/`)).map((k) => k.slice(u.length + 1)),
    read: async (u: string, n: string) => disk.get(`${u}/${n}`)!,
    write: async (u: string, n: string, b: Uint8Array) => { disk.set(`${u}/${n}`, b) },
    move: vi.fn(async (u: string, from: string, to: string) => {
      if (state.closedBefore === 'move') throw new Error('closed')
      disk.delete(`${u}/${to}`) // iOS removes the old file first
      if (state.closedBefore === 'put') throw new Error('closed')
      disk.set(`${u}/${to}`, disk.get(`${u}/${from}`)!)
      disk.delete(`${u}/${from}`)
    }),
    remove: async (u: string, n: string) => { disk.delete(`${u}/${n}`) },
    clear: async (u: string) => { for (const k of [...disk.keys()]) if (k.startsWith(`${u}/`)) disk.delete(k) },
  }
  const vault = {
    find: async (u: string) => {
      if (state.vaultFails) throw new Error('key store busy')
      return keys.has(u) ? cipher(keys.get(u)!) : null
    },
    create: vi.fn(async (u: string) => { const raw = webcrypto.getRandomValues(new Uint8Array(32)); keys.set(u, raw); return cipher(raw) }),
    destroy: async (u: string) => { keys.delete(u) },
  }
  return { disk, keys, state, vault, open: () => createWaitingDisk({ files, vault }) }
}

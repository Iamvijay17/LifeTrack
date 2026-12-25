// The real files and key store behind the changes that wait for a connection (waiting.ts). They live in the app's private DOCUMENT folder: the system may empty
// the cache folder, where the saved copy is, whenever it needs room. Sealed with AES-256-GCM by the phone's own crypto, like the saved copy.
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import type { Cipher } from './savedCopy'
import { createWaitingDisk, type WaitingFiles, type WaitingVault } from './waiting'

const KEY = 'lifetrack.outbox.' // + the account's id
const FOLDER = 'outbox'
// Never leaves this phone (a copy of the files on another one cannot be opened), and readable only while the phone itself is unlocked.
const options = (): SecureStore.SecureStoreOptions => ({ keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
const bytes = (text: string) => new TextEncoder().encode(text)

const folder = (uid: string) => new Directory(Paths.document, FOLDER, uid)
const files: WaitingFiles = {
  async list(uid) {
    const d = folder(uid)
    return d.exists ? d.list().map((f) => f.name) : []
  },
  read: (uid, name) => new File(folder(uid), name).bytes(),
  async write(uid, name, content) {
    folder(uid).create({ idempotent: true, intermediates: true })
    await new File(folder(uid), name).write(content)
  },
  async move(uid, from, to) { await new File(folder(uid), from).move(new File(folder(uid), to), { overwrite: true }) },
  async remove(uid, name) {
    const f = new File(folder(uid), name)
    if (f.exists) f.delete()
  },
  async clear(uid) {
    const d = folder(uid)
    if (d.exists) d.delete()
  },
}

const cipherOf = (key: AESEncryptionKey): Cipher => ({
  async seal(text, boundTo) {
    return (await aesEncryptAsync(bytes(text), key, { additionalData: bytes(boundTo) })).combined()
  },
  async open(sealed, boundTo) {
    const plain = await aesDecryptAsync(AESSealedData.fromCombined(sealed), key, { additionalData: bytes(boundTo) })
    return new TextDecoder().decode(plain as Uint8Array)
  },
})
const vault: WaitingVault = {
  async find(uid) {
    const key = await SecureStore.getItemAsync(KEY + uid, options())
    return key ? cipherOf(await AESEncryptionKey.import(key, 'base64')) : null
  },
  async create(uid) {
    const key = await AESEncryptionKey.generate()
    await SecureStore.setItemAsync(KEY + uid, await key.encoded('base64'), options())
    return cipherOf(key)
  },
  destroy: (uid) => SecureStore.deleteItemAsync(KEY + uid, options()),
}

export const waitingDisk = createWaitingDisk({ files, vault })

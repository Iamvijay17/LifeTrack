// The real saved copy: files in the app's private cache folder (left out of phone backups, and the system may clear it), sealed with AES-256-GCM by the
// phone's own crypto (expo-crypto). The key is made here and kept in the Keychain / Keystore, together with whose copy it opens.
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import { notifyManager } from '@tanstack/react-query'
import { HOME_TABLES, createSavedCopy, type Cipher, type CopyFiles, type CopyVault } from './savedCopy'

const KEY = 'lifetrack.saved-copy'
const FOLDER = 'saved-copy'
// Never leaves this phone, and readable only while the phone itself is unlocked.
const options = (): SecureStore.SecureStoreOptions => ({ keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
const bytes = (text: string) => new TextEncoder().encode(text)

const folder = () => new Directory(Paths.cache, FOLDER)
const files: CopyFiles = {
  async read(name) {
    const f = new File(folder(), name)
    return f.exists ? f.bytes() : null
  },
  async write(name, content) {
    folder().create({ idempotent: true, intermediates: true })
    await new File(folder(), name).write(content)
  },
  async remove(name) {
    const f = new File(folder(), name)
    if (f.exists) f.delete()
  },
  async clear() {
    const d = folder()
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
const vault: CopyVault = {
  async find(version) {
    const raw = await SecureStore.getItemAsync(KEY, options())
    if (!raw) return null
    const saved = JSON.parse(raw)
    if (saved.v !== version || typeof saved.uid !== 'string') return null
    return { uid: saved.uid, cipher: cipherOf(await AESEncryptionKey.import(saved.key, 'base64')) }
  },
  async create(version, uid) {
    const key = await AESEncryptionKey.generate()
    await SecureStore.setItemAsync(KEY, JSON.stringify({ v: version, uid, key: await key.encoded('base64') }), options())
    return cipherOf(key)
  },
  destroy: () => SecureStore.deleteItemAsync(KEY, options()),
}

export const savedCopy = createSavedCopy({ files, vault, tables: HOME_TABLES, withRows: notifyManager.schedule })

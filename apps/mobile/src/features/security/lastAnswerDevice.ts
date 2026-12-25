// What the server last said about the app lock (lastAnswer.ts), in this phone's own key store.
import * as SecureStore from 'expo-secure-store'
import { createLastAnswer } from './lastAnswer'

// Never leaves this phone, and readable only while the phone itself is unlocked.
export const lastAnswer = createLastAnswer(SecureStore, () => ({ keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }))

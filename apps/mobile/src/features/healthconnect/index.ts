// The real, device-backed Health Connect import (native library and storage injected into the testable service in ./service.ts).
import AsyncStorage from '@react-native-async-storage/async-storage'
import { api, store } from '../../data/client'
import { native } from './native'
import { createHealthConnect } from './service'

export const healthConnect = createHealthConnect({ native, storage: AsyncStorage, store, importHealth: api.importHealth })

import AsyncStorage from '@react-native-async-storage/async-storage'
import { createRecentSearches } from './recentSearches'

export const recentSearches = createRecentSearches(AsyncStorage)

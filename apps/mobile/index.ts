// The app's entry point: Expo Router, plus the home screen widget's background handler, which Android can call with no screen open (see register.ts).
import 'expo-router/entry'
import { Platform } from 'react-native'

if (Platform.OS === 'android') require('./src/features/widget/register')

// The app's entry point: Expo Router, plus what Android can call with no screen open: the home screen widget (widget/register.ts) and the answer buttons of
// the quick-log reminders (quicklog/task.ts). They belong here, not in app/: Expo Router loads those files only when the first screen is drawn.
import { installErrorHandling } from './src/lib/errors'
import 'expo-router/entry'
import { Platform } from 'react-native'

installErrorHandling()

if (Platform.OS === 'android') {
  /* eslint-disable @typescript-eslint/no-require-imports -- only on Android, so not as an import */
  require('./src/features/widget/register')
  require('./src/features/quicklog/task')
}

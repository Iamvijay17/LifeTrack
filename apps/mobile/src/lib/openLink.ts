import { Alert, Linking } from 'react-native'

/** Opens a page, a map or a mail outside the app. When nothing on the phone opens it, says so: otherwise the tap would seem to do nothing. */
export const openLink = (url: string) => { Linking.openURL(url).catch(() => Alert.alert('Could not open the link', 'No app on this phone opens it.')) }

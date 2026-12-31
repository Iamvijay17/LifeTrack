import { Alert } from 'react-native'

/** Native confirmation dialog as a promise. Resolves true only when the user confirms. */
export const confirm = (title: string, message?: string, confirmLabel = 'Delete', cancelLabel = 'Cancel') =>
  new Promise<boolean>((resolve) => {
    Alert.alert(title, message, [
      { text: cancelLabel, style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) })
  })
/** Before what was typed is thrown away without a word. The same question as on the web. */
export const confirmDiscard = () => confirm('Discard your changes?', 'What you’ve typed in this form won’t be saved.', 'Discard', 'Keep editing')

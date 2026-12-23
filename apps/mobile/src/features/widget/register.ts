// Android runs this app's JavaScript in the background, with no screen, when the widget is tapped, placed, resized or due for its half-hourly update.
// Imported from the entry file (index.ts), not from app/_layout.tsx: Expo Router loads its screens only when the first one is drawn, which never
// happens in a background start.
import { registerWidgetTaskHandler } from 'react-native-android-widget'
import { widget } from './index'
import { parseAction } from './snapshot'

registerWidgetTaskHandler(async ({ widgetAction, clickAction, clickActionData }) => {
  try {
    if (widgetAction === 'WIDGET_ADDED') await widget.added()
    else if (widgetAction === 'WIDGET_DELETED') await widget.removed()
    else if (widgetAction === 'WIDGET_CLICK') {
      const action = parseAction(clickAction, clickActionData)
      if (action) await widget.act(action)
    } else await widget.refresh() // WIDGET_UPDATE, WIDGET_RESIZED
  } catch { /* nothing to tell: the widget stays as it was, and the next update tries again */ }
})

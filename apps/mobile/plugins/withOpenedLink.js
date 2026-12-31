// Android may end the app in the background and keep only its place in the list of recent apps. When a link opens it again (a name on the home screen widget, the
// email for a new password), Android starts MainActivity with the intent from back then and hands the link over afterwards, in onNewIntent. React Native asks the activity for its
// first intent, so without this the link was lost and the app opened on the Dashboard.
const { withMainActivity } = require('expo/config-plugins')

const START = 'class MainActivity : ReactActivity() {\n'
const ADDED = `  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent) // the link that opened the app, also when the activity was started before
    super.onNewIntent(intent)
  }

`
const addTo = (code) => {
  if (code.includes('fun onNewIntent')) return code
  if (!code.includes(START)) throw new Error('plugins/withOpenedLink.js: MainActivity.kt looks different from before. Links must still open their page when the app was ended in the background.')
  return code.replace(START, START + ADDED)
}

module.exports = (config) => withMainActivity(config, (c) => { c.modResults.contents = addTo(c.modResults.contents); return c })
module.exports.addTo = addTo

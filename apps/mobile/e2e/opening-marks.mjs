// Puts a few lines into the sources that write to Android's log how far the app has come while it opens. Only for the builds that opening.mjs measures, never for
// a release: `node opening-marks.mjs <folder of the phone app>`, before the JavaScript is bundled. It stops when a place is no longer there.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const app = process.argv[2]
const put = (file, before, line) => {
  const path = join(app, file)
  const text = readFileSync(path, 'utf8')
  if (text.split(before).length !== 2) throw new Error(`${file}: "${before}" is there ${text.split(before).length - 1} times, expected once. Change opening-marks.mjs.`)
  writeFileSync(path, text.replace(before, () => `${line}\n${before}`))
}
const say = (name) => `console.info('[opening] ${name}')`

writeFileSync(join(app, 'opening-first.ts'), `${say('script')}\nexport {}\n`)
writeFileSync(join(app, 'index.ts'), `import './opening-first'\n${readFileSync(join(app, 'index.ts'), 'utf8')}`)
put('src/providers/AuthProvider.tsx', '      setSession(s)\n', `      ${say('sign-in')}`)
put('src/features/security/SecurityProvider.tsx', '    sync.setAccess(open, ', `    if (open) ${say('lock')}`)
// Home: drawn for the first time; handed to Android with its rows (its own copy or the server's); and with nothing but the server's rows, when the app has time
// again (two frames later).
put('app/(app)/(tabs)/index.tsx', '  const remaining = loading ', `  const said = (name: string) => { requestAnimationFrame(() => requestAnimationFrame(() => console.info('[opening] ' + name))) }
  useEffect(() => { said('home') }, [])
  require('react').useLayoutEffect(() => { if (!loading) console.info('[opening] rows') }, [loading])
  useEffect(() => { if (!loading && !unconfirmed) said('fresh') }, [loading, unconfirmed])`)

// Raises the patch number of the app version and mirrors it everywhere it is written down.
//   node scripts/bump-version.mjs          2.9.0 -> 2.9.1
// apps/mobile/app.config.ts is the source; the package.json files copy it. For a new minor or major, edit app.config.ts by hand.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CONFIG = 'apps/mobile/app.config.ts'
const MIRRORS = ['apps/mobile/package.json', 'apps/web/package.json']

export function bumpVersion(root) {
  const read = (f) => readFileSync(path.join(root, f), 'utf8')
  const config = read(CONFIG)
  const found = config.match(/^(\s*version: ')(\d+)\.(\d+)\.(\d+)'/m)
  if (!found) throw new Error(`No "version: 'x.y.z'" line in ${CONFIG}`)
  const next = `${found[2]}.${found[3]}.${Number(found[4]) + 1}`
  const writes = [[CONFIG, config.replace(found[0], `${found[1]}${next}'`)]]
  for (const file of MIRRORS) {
    const text = read(file)
    const line = /^( {2}"version": ")[^"]*"/m
    if (!line.test(text)) throw new Error(`No "version" in ${file}`)
    writes.push([file, text.replace(line, `$1${next}"`)])
  }
  // Everything was read and checked first, so a bad file leaves all of them untouched.
  for (const [file, text] of writes) writeFileSync(path.join(root, file), text)
  return next
}

// Real paths on both sides: a symlinked folder must not turn the command into a silent no-op.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  console.log(bumpVersion(path.resolve(import.meta.dirname, '..')))
}

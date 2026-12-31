// How long it takes from the tap on the icon until Home shows the rows, for several builds of the phone app taking turns on the same emulator.
// Started by .github/workflows/phone-opening.yml; README.md here says how it works. VERSIONS="old=/path/old.apk new=/path/new.apk"
import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { newAccount } from './backend.mjs'
import { addSample } from './sample.mjs'
import { slowLine } from './slow-line.mjs'
import { APP, ask, close, crashes, open, picture, see, shell, sleep, tap, type } from './device.mjs'

const versions = (process.env.VERSIONS ?? '').split(/\s+/).filter(Boolean).map((v) => ({ name: v.split('=')[0], apk: v.slice(v.indexOf('=') + 1) }))
const ROUNDS = Number(process.env.ROUNDS ?? 4)
const LINES = [{ name: 'server beside it', delay: 0, times: 4 }, { name: 'slow network (300 ms there and back)', delay: 300, times: 2 }]
const install = (apk) => execFileSync('adb', ['install', '-r', apk], { stdio: 'pipe', timeout: 180_000 })

/** What is measured, in the order it happens: from the moment Android gets the tap. */
const STEPS = {
  script: 'The app’s JavaScript begins',
  running: 'All its modules have run',
  'sign-in': 'The sign-in has been read',
  lock: 'The lock has been answered',
  frame: 'First frame (Android: "Displayed")',
  home: 'Home is drawn',
  rows: 'Home shows its rows',
  fresh: 'Home shows the server’s rows',
}
const line = await slowLine(Number(process.env.LINE_PORT ?? 54399), Number(new URL(process.env.SUPABASE_URL).port))

let lastLog = []
/** One cold start: what Android's log says about it, in milliseconds since the tap. */
async function opening() {
  await close()
  await sleep(1500)
  ask('logcat -c')
  await line.asked()
  const ahead = Math.round(Number(shell('date +%s.%N')) * 1000) - Date.now() // the emulator has a clock of its own
  open()
  // Ends with the first line that says so; it reads what was written before, too.
  try { execFileSync('adb', ['logcat', '-v', 'epoch', '-s', 'ReactNativeJS', '-m', '1', '-e', '\\[opening\\] fresh'], { timeout: 45_000, stdio: 'pipe' }) } catch { throw new Error(`Home did not get its rows. ${crashes().join(' | ')}`) }
  await sleep(4000) // the saved copy is written a little later
  const log = ask('logcat -d -v epoch').split('\n')
  const at = (what) => { const l = log.find((x) => what.test(x)); return l ? Number(/^\s*(\d+\.\d+)/.exec(l)[1]) * 1000 : NaN }
  lastLog = log
  const start = at(new RegExp(`START u0 .*${APP}/`))
  const times = Object.fromEntries(Object.keys(STEPS).map((s) => [s, Math.round(at(s === 'running' ? /Running "main"/ : s === 'frame' ? new RegExp(`Displayed ${APP}/`) : new RegExp(`\\[opening\\] ${s}\\b`)) - start)]))
  const asked = (await line.asked()).map((a) => ({ ...a, at: Math.round(a.at + ahead - start) }))
  return { times, asked }
}

const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2) }
const quarter = (list, q) => [...list].sort((a, b) => a - b)[Math.round((list.length - 1) * q)]

const account = await newAccount()
await line.delay(0)
const count = await addSample(account, new Date().toISOString().slice(0, 10))
install(versions[0].apk)
ask('logcat -G 8M')
ask(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`)
open()
await see('Welcome back', { within: 120_000 })
await type('Email', account.email)
await type('Password', account.password)
await tap('Sign in')
await see('Dashboard', { within: 60_000 }).catch((e) => { picture('sign-in'); throw e })
await sleep(8000)
console.log(`Signed in, ${count} rows of sample data. ${versions.map((v) => v.name).join(', ')}: ${ROUNDS} rounds.`)

// TEMPORARY
for (const name of (process.env.PROFILES ?? '').split(/\s+/).filter(Boolean)) {
  install(`${process.env.OUT}/profile-${name}.apk`)
  for (const [i, ms] of [[0, 0], [1, 0], [2, 0], [3, 300]]) { await line.delay(ms); console.log(name, i, JSON.stringify(await opening().catch((e) => e.message))); writeFileSync(`${process.env.OUT}/${name}-${i}.log`, lastLog.join('\n')) }
}
const got = [] // { version, line, times }
const lastAsked = new Map()
for (let round = 0; round < ROUNDS; round++) {
  // Each round begins with another version, so none always comes first.
  for (let i = 0; i < versions.length; i++) {
    const version = versions[(i + round) % versions.length]
    install(version.apk)
    await line.delay(0)
    await opening() // the first one after an installation is slower, and does not count
    for (const l of LINES) {
      await line.delay(l.delay)
      for (let n = 0; n < l.times; n++) {
        const { times, asked } = await opening()
        got.push({ version: version.name, line: l.name, times })
        lastAsked.set(`${version.name}, ${l.name}`, { asked, rows: times.rows })
        console.log(`round ${round + 1} ${version.name.padEnd(12)} ${l.name.slice(0, 12)} ${Object.entries(times).map(([s, t]) => `${s} ${t}`).join('  ')}`)
      }
    }
  }
}
for (const [name, { asked, rows }] of lastAsked) console.log(`\nWhat ${name} asked the server for until its rows were there (${rows} ms):\n${asked.filter((a) => a.at < rows + 300).map((a) => `  ${String(a.at).padStart(6)}  ${a.what}`).join('\n')}`)

let report = `### How fast the phone app opens (Android ${shell('getprop ro.build.version.release')} emulator, cold starts, taking turns)\n`
for (const l of LINES) {
  const of = (v, s) => got.filter((g) => g.version === v.name && g.line === l.name).map((g) => g.times[s]).filter(Number.isFinite)
  report += `\nMilliseconds since the tap, ${l.name}: the middle one of ${of(versions[0], 'rows').length} (half of them lie between)\n\n| | ${versions.map((v) => v.name).join(' | ')} |\n|---|${versions.map(() => '---').join('|')}|\n`
  for (const [s, words] of Object.entries(STEPS)) report += `| ${words} | ${versions.map((v) => { const t = of(v, s); return t.length ? `${middle(t)} (${quarter(t, 0.25)}–${quarter(t, 0.75)})` : '–' }).join(' | ')} |\n`
}
console.log(`\n${report}`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
await line.end()

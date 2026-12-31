// The phone (an Android emulator) used the way a person does: find a text on the screen, tap it, type, open the notifications. Only adb, no test library.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

export const APP = 'com.iamvijay.lifetrack'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] })
export const shell = (command) => adb('shell', command).trim()
/** The same, for a command that may fail: what it says, or ''. */
export const ask = (command) => { try { return shell(command) } catch { return '' } }

/** Waits until `look` gives something, and gives that back. `what` says in words what was waited for. */
export async function until(what, look, { within = 30_000, every = 700 } = {}) {
  const end = Date.now() + within
  for (;;) {
    const got = await look()
    if (got) return got
    if (Date.now() > end) throw new Error(typeof what === 'function' ? await what() : `Waited ${Math.round(within / 1000)} s: ${what}`)
    await sleep(every)
  }
}

// ---- the screen
const plain = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
/** What is on the screen, top to bottom: { text, label, kind, checked, x, y, box }. `label` is what TalkBack would read. */
export async function screen() {
  for (let tries = 0; ; tries++) {
    let xml = ''
    try { xml = adb('exec-out', 'uiautomator dump /dev/tty') } catch (e) { xml = String(e.stdout ?? '') }
    if (xml.includes('</hierarchy>')) {
      return [...xml.matchAll(/<node ([^>]*?)\/?>/g)].map(([, a]) => {
        const of = (name) => plain(new RegExp(`(?:^| )${name}="([^"]*)"`).exec(a)?.[1] ?? '')
        const [left, top, right, bottom] = of('bounds').match(/-?\d+/g)?.map(Number) ?? [0, 0, 0, 0]
        return { text: of('text'), label: of('content-desc'), kind: of('class').split('.').pop(), checked: of('checked') === 'true', app: of('package'), box: { left, top, right, bottom }, x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
      }).filter((n) => n.box.right > n.box.left && n.box.bottom > n.box.top)
    }
    if (tries >= 15) throw new Error(`The screen could not be read: ${xml.slice(0, 200)}`)
    await sleep(500) // "could not get idle state": something still moves
  }
}
const says = (n, what) => (typeof what === 'string' ? n.text === what || n.label === what : what.test(n.text) || what.test(n.label))
export const wordsOf = (nodes) => [...new Set(nodes.flatMap((n) => [n.text, n.label]).filter(Boolean))]
const written = async () => wordsOf(await screen()).join(' | ').slice(0, 1500)

/** Waits for a text or label (a string: exactly that; or a RegExp). */
export const see = (what, { within = 25_000, nth = 0 } = {}) =>
  until(async () => `"${what}" is not on the screen. It shows: ${await written()}`, async () => (await screen()).filter((n) => says(n, what))[nth], { within })
export const gone = (what, { within = 15_000 } = {}) =>
  until(async () => `"${what}" is still on the screen: ${await written()}`, async () => !(await screen()).some((n) => says(n, what)), { within })
export async function tap(what, o) {
  const n = await see(what, o)
  shell(`input tap ${n.x} ${n.y}`)
  await sleep(500)
  return n
}
/** Swipes up until the text is in the part of the screen that nothing lies over, and taps it there. */
export async function scrollTo(what, { swipes = 12 } = {}) {
  const [w, h] = size()
  for (let i = 0; i <= swipes; i++) {
    const n = (await screen()).find((x) => says(x, what) && x.y > h * 0.08 && x.y < h * 0.9)
    if (n) return n
    shell(`input swipe ${w / 2} ${Math.round(h * 0.7)} ${w / 2} ${Math.round(h * 0.35)} 400`)
    await sleep(600)
  }
  throw new Error(`"${what}" was not found by scrolling. The screen shows: ${await written()}`)
}
/** Types into the field with this label. In short pieces: a long burst loses letters. */
export async function type(field, text) {
  const at = await until(async () => `There is no field "${field}". The screen shows: ${await written()}`, async () => (await screen()).find((n) => n.kind === 'EditText' && n.label === field))
  shell(`input tap ${at.x} ${at.y}`)
  await sleep(700)
  for (const piece of text.match(/.{1,5}/gs)) { shell(`input text '${piece.replaceAll(' ', '%s')}'`); await sleep(120) }
  await sleep(300)
  const now = (await screen()).find((n) => n.kind === 'EditText' && n.label === field)?.text ?? ''
  if (now !== text && !/^•+$/.test(now)) throw new Error(`"${field}" says "${now}" after typing "${text}"`)
}
/** Empties the field with this label. */
export async function clear(field, letters) {
  const at = (await screen()).find((n) => n.kind === 'EditText' && n.label === field)
  if (!at) throw new Error(`There is no field "${field}". The screen shows: ${await written()}`)
  shell(`input tap ${at.box.right - 12} ${at.y}`)
  await sleep(500)
  shell('input keyevent KEYCODE_MOVE_END')
  shell(`input keyevent ${Array(letters).fill('KEYCODE_DEL').join(' ')}`)
}
let wh = null
const size = () => (wh ??= /(\d+)x(\d+)/.exec(shell('wm size').split('\n').pop()).slice(1).map(Number))

// ---- the app
export const running = () => ask(`pidof ${APP}`).split(/\s+/).filter(Boolean)
export const open = (link = '') => { shell(link ? `am start -W -a android.intent.action.VIEW -d 'lifetrack://${link}' ${APP}` : `am start -W -n ${APP}/.MainActivity`) }
export const home = async () => { shell('input keyevent KEYCODE_HOME'); await sleep(800) }
/** Ends the app the way Android does when it needs the memory: its alarms stay. Needs `adb root`. */
export async function close() {
  await home()
  for (const pid of running()) ask(`kill -9 ${pid}`)
  await until('the app has ended', () => !running().length)
}
/** Ends it like "Force stop" in Android's settings: its alarms are gone. */
export const forceStop = () => shell(`am force-stop ${APP}`)
export const online = (on) => shell(`cmd connectivity airplane-mode ${on ? 'disable' : 'enable'}`)

// ---- notifications
export const notified = (text) => ask('dumpsys notification --noredact').split('NotificationRecord').some((r) => r.includes(`pkg=${APP}`) && r.includes(text))
export const shade = async (show) => { shell(`cmd statusbar ${show ? 'expand-notifications' : 'collapse'}`); await sleep(1500) }

// ---- for the report
const OUT = process.env.OUT ?? 'phone-report'
export function picture(name) {
  try { mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6, timeout: 30_000 })) } catch { /* a report without the picture */ }
}
export const clearLog = () => ask('logcat -c')
/** Crashes of the app since the log was cleared, and errors its JavaScript reported. */
export const crashes = () => ask(`logcat -d -v brief AndroidRuntime:E ReactNativeJS:E libc:F '*:S'`).split('\n').filter((l) => /FATAL|ReactNativeJS|Exception|signal \d+/.test(l) && !/beginning of/.test(l)).slice(0, 15)

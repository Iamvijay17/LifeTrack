// Uses LifeTrack's home screen widget on a real Android (an emulator): places it through the launcher, taps it while the app is closed, switches a lock on, and
// restarts the phone. Started by .github/workflows/phone.yml. What it needs and what it covers: README.md here.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { newAccount } from './backend.mjs'
import { APP, ask, clearLog, close, crashes, home, notified, open, phone, picture, running, screen, see, shade, shell, sleep, swipeUp, tap, type, until, wordsOf } from './device.mjs'

const results = []
async function check(name, run) {
  const from = Date.now()
  const result = { name, ok: true, note: '' }
  results.push(result)
  clearLog()
  try {
    result.note = (await run()) ?? ''
  } catch (e) {
    Object.assign(result, { ok: false, note: e.message })
    picture(`widget-${results.length}-${name.replace(/\W+/g, '-').slice(0, 60)}`)
  }
  const bad = crashes()
  if (bad.length) Object.assign(result, { ok: false, note: `${result.note}\nThe app reported:\n${bad.join('\n')}` })
  result.seconds = Math.round((Date.now() - from) / 1000)
  console.log(`${result.ok ? 'ok    ' : 'FAILED'} ${name} (${result.seconds} s)${result.note ? `\n       ${result.note.replaceAll('\n', '\n       ')}` : ''}`)
  return result.ok
}
const expect = (what, got, wanted) => { if (got !== wanted) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(wanted)}`) }
const tell = async (what) => console.log(`       ${what}: ${wordsOf(await screen()).join(' | ').slice(0, 1500)}`)

// ---- the account: little enough that every row fits on the widget. It lives where it is about one o'clock now, so no day ends while this runs.
const ahead = 13 - new Date().getUTCHours()
const timezone = ahead ? `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}` : 'Etc/UTC' // the sign in these names is the other way round
const local = (minutes = 0) => new Date(Date.now() + (ahead * 60 + minutes) * 60_000).toISOString()
const today = local().slice(0, 10)
const account = await newAccount()
await account.settings({ timezone, water_goal_ml: 3000 })
const habit = (name) => ({ name, color: '#22C55E', frequency: 'daily', start_date: today })
const [stretch, read] = await account.add('habits', [habit('Stretch'), habit('Read a page')])
const [rent] = await account.add('tasks', [{ title: 'Pay the rent', due_date: today }])
await account.add('water_logs', [{ log_date: today, log_time: '09:00', amount_ml: 500 }])
const PRIVATE = /Stretch|Read a page|Pay the rent|Water|\d ml/
const ticks = async (h) => (await account.rows('habit_logs', `habit_id=eq.${h.id}`)).map((l) => `${l.log_date} ${l.status}`).join()
const task = async () => (await account.rows('tasks', `id=eq.${rent.id}`))[0].status
const drinks = () => account.rows('water_logs', 'order=created_at')
/** The lock is switched on and off from "another device": a second sign-in of the same person. */
const elsewhere = await (async () => {
  const post = async (path, body, token = process.env.SUPABASE_ANON_KEY) => {
    const r = await fetch(process.env.SUPABASE_URL + path, { method: 'POST', headers: { apikey: process.env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`${path.split('?')[0]} answered ${r.status}: ${(await r.text()).slice(0, 300)}`)
    return r.json()
  }
  const { access_token } = await post('/auth/v1/token?grant_type=password', { email: account.email, password: account.password })
  return (name, args) => post(`/rest/v1/rpc/${name}`, args, access_token)
})()
const PIN = '4826'
console.log(`An account in ${timezone} (now ${local().slice(11, 16)}) with two habits, a task and a drink.`)

/** After `close()`. The launcher ends with the app, whose picture it shows, and comes back: opened before that, the app could lie behind it. */
const openAgain = async () => { await see(ADD); await sleep(3000); open() }

/** What the widget did with taps for which its size had changed in between (patches/react-native-android-widget). A restart empties Android's log, so ask before it. */
const sayJudged = () => {
  const taps = ask('logcat -d -v time | grep "RNWidget.*Tap"')
  if (taps) console.log(`       Taps after a change of size:\n${taps}`)
}

// ---- the widget
const placed = () => {
  const list = /\nWidgets:([\s\S]*?)(\n\S|$)/.exec(ask('dumpsys appwidget'))?.[1] ?? ''
  return list.split(/\n\s*\[\d+\] /).filter((w) => w.includes(`${APP}/`)).map((w) => Number(/id=(\d+)/.exec(w)?.[1]))
}
/** What Android sends every half hour. */
const halfHourly = () => shell(`am broadcast -a android.appwidget.action.APPWIDGET_UPDATE -n ${APP}/.widget.TodayWidget --eia appWidgetIds ${placed().join()}`)
/** The colour of one point of the screen: the widget is a picture, and only its labels can be read. */
const colourAt = (x, y) => {
  const raw = execFileSync('adb', ['exec-out', 'screencap'], { maxBuffer: 64e6, timeout: 30_000 })
  const [w, h] = [raw.readUInt32LE(0), raw.readUInt32LE(4)]
  return [...raw.subarray(raw.length - (w * h - y * w - x) * 4).subarray(0, 3)]
}
const VIOLET = [124, 58, 237]
const ADD = 'Add 250 ml of water'
/** The widget shows its data, and the picture is really there: the button for water is violet. */
const drawn = async (within = 60_000) => {
  const b = await see(ADD, { within })
  let last = ''
  await until(() => `The button for water is not violet but ${last}.`, () => { last = colourAt(b.box.left + Math.round(6 * phone().dp), b.y); return VIOLET.every((c, i) => Math.abs(c - last[i]) < 16) }, { within: 15_000 })
}
/** The size the launcher has named, and the one the widget's library has measured at a tap. */
const sizes = () => `${(ask('dumpsys appwidget').match(/appWidget(Min|Max)(Width|Height)=\d+|appWidgetSizes=\[[^\]]*\]/g) ?? []).join(' ')} measured: ${ask(`cat /data/data/${APP}/shared_prefs/rnwidget.measured_sizes.xml`).match(/name="[^"]*"( value="\d+")?/g)?.join(' ') ?? 'nothing yet'}`
/** One tap on the widget with nothing of the app running, until `saved`. A tap that did nothing is a fault, also when the next one works. */
const tapClosed = async (what, saved) => {
  for (let i = 0; ; i++) {
    await close()
    await see(what)
    if (!running().length) break
    if (i >= 10) throw new Error('Android starts the app again and again.') // after a restart it tells every app about it, one after the other
    await sleep(3000)
  }
  const from = Date.now()
  console.log(`       Sizes before the tap: ${sizes()}`)
  await tap(what)
  try { await until(`${what} is in the database`, saved, { within: 60_000 }) }
  catch {
    await tell('One minute after the tap the home screen shows')
    console.log(ask(`logcat -d -v time | grep -E 'WM-|RNWidget|ReactNative|AppWidget|${APP}' | tail -40`))
    await tap(what)
    await until(`${what} is not in the database after a second tap either`, saved, { within: 60_000 })
    throw new Error(`The first tap on "${what}" did nothing. The second one was saved.`)
  }
  console.log(`       Sizes after it: ${sizes()}`)
  return `Saved ${Math.round((Date.now() - from) / 1000)} s after the tap.`
}

ask(`pm clear ${APP}`) // another check may have left somebody signed in
ask(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`) // Android 13 and later

const ready = await check('Signing in', async () => {
  open()
  await see('Welcome back', { within: 120_000 })
  await type('Email', account.email)
  await type('Password', account.password)
  await tap('Sign in')
  await see('Dashboard', { within: 60_000 })
  await sleep(5000)
}) && await check('The widget is placed through the launcher and shows today, with the app closed', async () => {
  await close()
  await home() // twice: the first page of the home screen
  await tell('The home screen')
  // An empty spot: no icon and no widget near it.
  const { width: w, height: h } = phone()
  const things = (await screen()).filter((n) => (n.text || n.label) && n.box.bottom - n.box.top < h * 0.4)
  const free = [0.45, 0.4, 0.5, 0.35, 0.55, 0.3].map((part) => Math.round(h * part)).find((y) => !things.some((n) => n.box.left < w / 2 && n.box.right > w / 2 && n.box.top - 20 < y && n.box.bottom + 20 > y))
  if (!free) throw new Error('There is no empty spot on the home screen.')
  shell(`input swipe ${w / 2} ${free} ${w / 2} ${free} 1500`)
  await sleep(1000)
  await tell('After a long press')
  await tap('Widgets')
  await sleep(2500)
  await tell('The list of widgets')
  const inView = async (what) => (await screen()).find((n) => (what.test(n.text) || what.test(n.label)) && n.y > h * 0.15 && n.y < h * 0.88)
  const bring = async (what) => {
    for (let i = 0; i < 15; i++) {
      const n = await inView(what)
      if (n) return n
      await swipeUp(0.3, 500)
    }
    await tell('The end of the list')
    throw new Error(`${what} is not in the launcher's list of widgets.`)
  }
  const WIDGET = /^LifeTrack today/
  const found = await bring(/^LifeTrack/)
  if (!(await inView(WIDGET))) { shell(`input tap ${found.x} ${found.y}`); await sleep(1500) } // Android 12 and later: the app's widgets are folded away
  await tell('LifeTrack in the list')
  // Held until the launcher lets go of the list, then moved in steps: `input draganddrop` starts too early for Android 14 and only scrolls the list.
  for (const higher of [0, 70 * phone().dp]) { // on its name, then on its picture
    const cell = await bring(WIDGET)
    const [x, y, toX, toY] = [cell.x, Math.round(cell.y - higher), w / 2, Math.round(h * 0.45)]
    const steps = [0.1, 0.3, 0.6, 0.9, 1].map((part) => `input motionevent MOVE ${Math.round(x + (toX - x) * part)} ${Math.round(y + (toY - y) * part)}`)
    shell([`input motionevent DOWN ${x} ${y}`, 'sleep 2', ...steps, 'sleep 1', `input motionevent MOVE ${toX} ${toY + 4}`, `input motionevent UP ${toX} ${toY + 4}`].join('; '))
    await sleep(2500)
    await tell('After the drag')
    if (placed().length) break
  }
  await until('the widget is on the home screen', () => placed().length === 1, { within: 15_000 })
  await home() // away from the frame for its size
  await drawn(90_000)
  await tell('The widget')
  for (const what of ['Complete Stretch', 'Complete Read a page', 'Complete Pay the rent', 'Today. 0 of 3 done', 'Water today 500 ml of 3,000 ml']) await see(what)
})

if (ready) {
  await check('A habit is ticked on the widget with the app closed: saved once, and done in the app too', async () => {
    const note = await tapClosed('Complete Stretch', async () => (await ticks(stretch)) === `${today} done`)
    await see('Mark not done Stretch')
    await see('Today. 1 of 3 done')
    await sleep(10_000)
    expect('Ticks in the database', await ticks(stretch), `${today} done`)
    open('habits')
    await see('Undo Stretch', { within: 60_000 })
    return note
  })

  await check('A name on the widget opens its page after Android has ended the app, and the icon still opens Home', async () => {
    await close()
    await tap('Stretch, habit, done')
    await see('Undo Stretch', { within: 60_000 })
    await close()
    await openAgain()
    await see(/^Good (morning|afternoon|evening)/, { within: 60_000 }).catch((e) => {
      console.log(ask(`logcat -d -v time | grep -E 'ActivityTaskManager|ReactNativeJS|FATAL|AndroidRuntime|has died|Killing' | tail -40`))
      throw e
    })
  })

  await check('A task is done on the widget with the app closed', async () => {
    const note = await tapClosed('Complete Pay the rent', async () => (await task()) === 'done')
    await see('Mark not done Pay the rent')
    return note
  })

  await check('A tap counts also while the app is just starting for a redraw (6 times, at other moments)', async () => {
    for (let i = 0; i < 6; i++) { // an even number: Stretch is done again afterwards
      const [what, wanted] = i % 2 ? ['Complete Stretch', `${today} done`] : ['Mark not done Stretch', '']
      await close()
      const at = await see(what)
      shell(`(am broadcast -a android.appwidget.action.APPWIDGET_UPDATE -n ${APP}/.widget.TodayWidget --eia appWidgetIds ${placed().join()} > /dev/null &); sleep 0.${i}; input tap ${at.x} ${at.y}`)
      await until(`round ${i + 1}: the tap on "${what}" is in the database`, async () => (await ticks(stretch)) === wanted, { within: 45_000 })
      await sleep(3000)
    }
  })

  await check('Water is added on the widget with the app closed: once, with the right amount, also after a double tap', async () => {
    const note = await tapClosed(ADD, async () => (await drinks()).length > 1)
    await see('Water today 750 ml of 3,000 ml')
    await sleep(10_000)
    expect('Drinks after one tap', (await drinks()).map((d) => d.amount_ml).join(), '500,250')
    await close()
    const b = await see(ADD)
    shell(`input tap ${b.x} ${b.y} && input tap ${b.x} ${b.y}`)
    await until('the next drink is in the database', async () => (await drinks()).length > 2, { within: 60_000 })
    await sleep(15_000)
    expect('Drinks after a double tap', (await drinks()).map((d) => d.amount_ml).join(), '500,250,250')
    await see('Water today 1,000 ml of 3,000 ml')
    return note
  })

  /** The widget says that it is locked and nothing else, and a tap on it saves nothing. */
  const shut = async () => {
    await see(/^LifeTrack is locked/, { within: 60_000 })
    const told = wordsOf(await screen()).filter((s) => PRIVATE.test(s))
    if (told.length) throw new Error(`A lock is on, but the home screen shows: ${told.join(' | ')}`)
  }
  const unlock = async () => { await elsewhere('disable_app_lock', { p_pin: PIN }); await close(); halfHourly(); await drawn() }

  await check('With the app lock on, the widget shows nothing private and saves nothing', async () => {
    await close()
    await elsewhere('set_pin', { p_pin: PIN })
    await tap('Complete Read a page') // the widget cannot know of the lock yet: it asks before it saves
    await shut()
    await sleep(10_000)
    expect('Ticks in the database', await ticks(read), '')
    halfHourly()
    await sleep(15_000)
    await shut()
    await unlock()
    await see('Complete Read a page')
  })

  await check('With a module lock on, too', async () => {
    await close()
    await elsewhere('set_pin', { p_pin: PIN })
    await elsewhere('set_lock_modules', { p_scope: 'modules', p_modules: ['health'] })
    await tap(ADD)
    await shut()
    await sleep(10_000)
    expect('Drinks in the database', (await drinks()).length, 3)
    await unlock()
  })

  // ---- the restart
  const QUESTION = 'How much water did you drink?'
  const alarms = () => ask('dumpsys alarm').split('Alarm{').slice(1).filter((a) => a.slice(0, 700).includes(APP) && a.slice(0, 700).includes('expo.modules.notifications')).length
  let due = 0
  const back = await check('The phone is restarted: the widget draws again and still saves, without opening the app', async () => {
    const minutes = 8
    const [{ habit_prefs }] = await account.rows('user_settings')
    const item = { id: 'drinks', type: 'water', on: true, question: QUESTION, values: [250, 500], skip: true, schedule: { mode: 'times', times: [local(minutes).slice(11, 16)] }, days: [0, 1, 2, 3, 4, 5, 6] }
    await account.settings({ habit_prefs: { ...habit_prefs, quick_logs: [item] } })
    due = Math.floor(Date.now() / 60_000 + minutes) * 60_000
    await close()
    await openAgain()
    await see('Dashboard', { within: 60_000 })
    await until('the reminder is planned', () => alarms() > 0, { within: 60_000 })
    await close()
    const start = () => ask('cat /proc/sys/kernel/random/boot_id')
    const before = start()
    const from = Date.now()
    sayJudged()
    execFileSync('adb', ['reboot'], { timeout: 60_000 })
    await until('the phone has gone down and answers again', () => { const now = start(); return now && now !== before }, { within: 300_000, every: 2000 })
    for (let i = 1; ; i++) { // the connection to a phone that is starting may break off once more
      try { execFileSync('bash', [fileURLToPath(new URL('./start.sh', import.meta.url))], { stdio: 'inherit', timeout: 600_000 }); break }
      catch (e) { if (i === 3) throw e; await sleep(5000) }
    }
    const up = Math.round((Date.now() - from) / 1000)
    await home()
    await drawn(180_000)
    const seen = Math.round((Date.now() - from) / 1000)
    await tell('The home screen after the restart')
    await see('Mark not done Stretch')
    const note = await tapClosed('Complete Read a page', async () => (await ticks(read)) === `${today} done`)
    return `The phone was up after ${up} s, the widget after ${seen} s. ${note}`
  })

  if (due) await check('The reminder planned before the restart comes at its minute, and its button saves', async () => {
    const left = Math.round((due - Date.now()) / 1000)
    if (left < 0 && !back) throw new Error('The restart took longer than the reminder.')
    await until('the reminder is planned again', () => alarms() > 0 || notified(QUESTION), { within: Math.max(30_000, due - Date.now()) })
    await until('the reminder came', () => notified(QUESTION), { within: Math.max(60_000, due - Date.now() + 5 * 60_000), every: 1000 })
    const late = Math.max(0, Math.round((Date.now() - due) / 1000))
    const had = (await drinks()).length
    await close()
    await shade(true)
    if (!(await screen()).some((n) => n.text === '+500 ml')) await tap(/^Expand/).catch(() => {})
    await tap('+500 ml')
    await until('+500 ml is in the database', async () => (await drinks()).length > had, { within: 60_000 })
    await sleep(10_000)
    await shade(false)
    const now = await drinks()
    expect('Drinks after one tap', now.length - had, 1)
    expect('Millilitres saved', now.at(-1).amount_ml, 500)
    await home()
    await see('Water today 1,500 ml of 3,000 ml', { within: 60_000 })
    if (late > 30) throw new Error(`The drink was saved, but the reminder came ${late} s late.`)
    return `${left} s were left when the phone was ready. It came ${late} s after its minute.`
  })
}
await home()
sayJudged()

const failed = results.filter((r) => !r.ok)
const table = ['| | Check | Seconds |', '|---|---|---|', ...results.map((r) => `| ${r.ok ? '✅' : '❌'} | ${r.name} | ${r.seconds} |`)].join('\n')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### The widget on Android ${shell('getprop ro.build.version.release')}\n\n${table}\n`)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`)
process.exit(failed.length ? 1 : 0)

// Uses the release build of the phone app on a real Android (an emulator), the way a person does, and looks in the database what arrived there.
// Started by .github/workflows/phone.yml. What it needs and what it covers: README.md here.
import { appendFileSync } from 'node:fs'
import { errorsTold, newAccount } from './backend.mjs'
import { addSample } from './sample.mjs'
import { aboutApp, APP, ask, clear, clearLog, clockAhead, close, crashes, forceStop, gone, home, nameless, notified, online, open, overlaps, picture, screen, running, scrollTo, see, shade, shell, sleep, swipeUp, tap, type, until, wordsOf } from './device.mjs'

const results = []
async function check(name, run) {
  const from = Date.now()
  const result = { name, ok: true, note: '' }
  results.push(result)
  clearLog()
  try {
    result.note = (await run()) ?? ''
  } catch (e) {
    Object.assign(result, { ok: false, note: `${e.message}\nAndroid: ${aboutApp().join('\n         ')}` })
    picture(`${results.length}-${name.replace(/\W+/g, '-').slice(0, 60)}`)
  }
  const bad = crashes()
  if (bad.length) Object.assign(result, { ok: false, note: `${result.note}\nThe app reported:\n${bad.join('\n')}` })
  result.seconds = Math.round((Date.now() - from) / 1000)
  console.log(`${result.ok ? 'ok    ' : 'FAILED'} ${name} (${result.seconds} s)${result.note ? `\n       ${result.note.replaceAll('\n', '\n       ')}` : ''}`)
}
const expect = (what, got, wanted) => { if (got !== wanted) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(wanted)}`) }

// The account lives in a time zone where it is about one o'clock now, so no day ends and no night begins while this runs.
const ahead = 13 - new Date().getUTCHours()
const timezone = ahead ? `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}` : 'Etc/UTC' // the sign in these names is the other way round
const local = (minutes = 0) => new Date(Date.now() + (ahead * 60 + minutes) * 60_000).toISOString()
const today = local().slice(0, 10)

const account = await newAccount()
await account.settings({ timezone, water_goal_ml: 5000 }) // more than is drunk here: once the goal is reached, no more reminders come that day
const sampleRows = await addSample(account, today)
// A habit that was paused on the web four days ago, after twelve days in a row.
const day = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const [paused] = await account.add('habits', [{ name: 'Walk the dog', color: '#22C55E', frequency: 'daily', start_date: day(-16) }])
await account.add('habit_logs', Array.from({ length: 12 }, (_, i) => ({ habit_id: paused.id, log_date: day(i - 16), status: 'done' })))
await account.add('habit_pauses', [{ habit_id: paused.id, start_date: day(-4) }])
console.log(`An account in ${timezone} (now ${local().slice(11, 16)}) with ${sampleRows} rows of sample data.`)

const drinksBefore = (await account.rows('water_logs')).length
const drinks = async () => (await account.rows('water_logs', 'order=created_at')).slice(drinksBefore)

ask(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`) // Android 13 and later; before that nobody has to allow them

await check('A wrong password is refused, the right one opens Home', async () => {
  open()
  await see('Welcome back', { within: 120_000 })
  await type('Email', account.email)
  await type('Password', 'not-the-password')
  await tap('Sign in')
  await see('Incorrect email or password.')
  await clear('Password', 20)
  await type('Password', account.password)
  await tap('Sign in')
  await see('Dashboard', { within: 60_000 })
  await see(/^Good (morning|afternoon|evening)/)
})

const PAGES = {
  '': 'Dashboard', 'module/calendar': 'Calendar', 'module/goals': 'Goals & Milestones', 'module/learning': 'Career & Learning', 'module/focus': 'Focus Timer', 'module/jobs': 'Job Switch',
  'module/fitness': 'Gym & Fitness', 'module/health': 'Sleep & Health', 'module/nutrition': 'Food & Nutrition', 'module/notes': 'Notes & Journal', 'module/time': 'Time Audit',
  'module/routines': 'Routines', 'module/then-now': 'Then vs Now', 'module/analytics': 'Analytics', 'module/notifications': 'Notifications', 'module/search': 'Search all of LifeTrack',
  'module/settings': 'Settings', 'module/security': 'Security & Privacy', 'module/health-connect': 'Health Connect', 'module/app-update': 'App updates', help: 'Help & Support',
  'sync-check': 'Account & sync check', planner: 'Planner', habits: 'Habits', finance: 'Finance', more: 'More',
}
const WRONG = /\bNaN\b|\bundefined\b|\[object |Invalid Date|Something went wrong|Could not load|Unmatched Route|doesn.t exist|\b20\d\d-\d\d-\d\d\b|\b(0\d|1[3-9]|2[0-4]):[0-5]\d\b(?! [AP]M)/i // the last two: a date, and a time of the 24-hour clock, as a computer writes them
/** Goes through every page from top to bottom. `faults` says what is wrong with what is on the screen; `told` gets all that a page has said. `set`: the pictures' name. */
async function everyPage(set, faults, told = () => {}) {
  const found = []
  for (const [link, title] of Object.entries(PAGES)) {
    if (!link) forceStop() // so that it opens with Home
    open(link)
    try {
      await see(title, { within: 60_000 })
      await sleep(1200)
      picture(`${set}/${link.replace(/\W/g, '-') || 'home'}`)
      const read = new Set()
      const wrong = new Set()
      for (let part = 0; part < 6; part++) {
        const before = read.size
        const nodes = await screen()
        for (const w of wordsOf(nodes)) read.add(w)
        let bad = faults(nodes)
        if (bad.length) { // only what stays: not a message that lies over the page for some seconds, or a page that is still coming
          await sleep(6000)
          const still = faults(await screen())
          bad = bad.filter((w) => still.includes(w))
        }
        for (const w of bad) wrong.add(w)
        if (part && read.size === before) break // the end of the page
        await swipeUp(0.5, 250)
      }
      if (wrong.size) found.push(`${title}: ${[...wrong].join(' | ')}`)
      told(title, [...read].join(' | '))
    } catch (e) {
      picture(`${set}/${link.replace(/\W/g, '-') || 'home'}-failed`)
      found.push(`${title}: ${e.message}`)
    }
  }
  if (found.length) throw new Error(found.join('\n'))
}
await check(`Every page opens and shows its data (${Object.keys(PAGES).length} pages)`, () =>
  everyPage('pages', (nodes) => [...wordsOf(nodes).filter((w) => WRONG.test(w)), ...nameless(nodes), ...overlaps(nodes)], (title, all) => console.log(`       ${title}: ${all.slice(0, 5000)}`)))

/** The page of a tab, from its start: a tap on the tab that is open brings it back up. */
const tab = async (link, name) => { open(link); await see(name); await tap(name); await sleep(800) }

await check('A habit paused on the web keeps its streak', async () => {
  await tab('habits', 'Habits')
  await scrollTo(/^12d · /)
})

await check('A habit is made and ticked, and the tick is taken back', async () => {
  await tab('habits', 'Habits') // the check before has left it further down
  await tap('＋ New')
  await type('Name', 'Stretch')
  await tap('Create habit')
  await until('the habit is in the database', async () => (await account.rows('habits', 'name=eq.Stretch')).length === 1)
  const [habit] = await account.rows('habits', 'name=eq.Stretch')
  const ticks = async () => (await account.rows('habit_logs', `habit_id=eq.${habit.id}`)).map((l) => `${l.log_date} ${l.status}`).join()
  await scrollTo('Complete Stretch')
  await tap('Complete Stretch')
  await until('the tick is in the database', async () => (await ticks()) === `${today} done`)
  await tap('Undo Stretch')
  await until('the tick is gone from the database', async () => (await ticks()) === '')
})

await check('A task is added and done', async () => {
  await tab('planner', 'Planner')
  await tap('＋ New')
  await type('Title', 'Water the plants')
  await tap('Add task')
  const tasks = () => account.rows('tasks', 'title=eq.Water%20the%20plants')
  await until('the task is in the database', async () => (await tasks()).length === 1)
  await scrollTo('Complete Water the plants')
  await tap('Complete Water the plants')
  await until('the task is done in the database', async () => (await tasks())[0].status === 'done')
})

const QUESTION = 'How much water did you drink?'
/** A reminder so many minutes from now, on the minute; gives that moment back. */
const remindIn = async (minutes) => {
  const [{ habit_prefs }] = await account.rows('user_settings')
  const item = { id: 'drinks', type: 'water', on: true, question: QUESTION, values: [250, 500], skip: true, schedule: { mode: 'times', times: [local(minutes).slice(11, 16)] }, days: [0, 1, 2, 3, 4, 5, 6] }
  await account.settings({ habit_prefs: { ...habit_prefs, quick_logs: [item] } })
  return Math.floor(Date.now() / 60_000 + minutes) * 60_000
}
/** The reminders Android will show at their time, with or without the app: `at` one moment, or all of them. */
const alarms = (at = '') => ask('dumpsys alarm').split('Alarm{').slice(1).filter((a) => a.slice(0, 700).includes(APP) && a.slice(0, 700).includes('expo.modules.notifications') && a.slice(0, 120).includes(`hen ${at}`)).length
/** The app has read the new reminder, and Android knows it and those of the days after. */
const planned = (due) => until('the reminders of a week are planned', () => alarms(due) && alarms() >= 7, { within: 60_000 })
/** Waits for the reminder, answers it with the app closed, and looks at what was saved. */
const answer = async (button, { due, before, amount }) => {
  await until('the reminder came', () => notified(QUESTION), { within: 10 * 60_000, every: 1000 })
  const late = Math.max(0, Math.round((Date.now() - due) / 1000))
  await close() // showing the reminder has started a part of the app: end it again, so that the tap finds nothing running
  await shade(true)
  if (!(await screen()).some((n) => n.text === button)) await tap(/^Expand/).catch(() => {})
  await tap(button)
  await until(`${button} is in the database`, async () => (await drinks()).length > before, { within: 60_000 })
  await sleep(10_000)
  await shade(false)
  const now = await drinks()
  expect('Drinks after one tap', now.length - before, 1)
  expect('Millilitres saved', now.at(-1).amount_ml, amount)
  if (late > 30) throw new Error(`The drink was saved, but the reminder came ${late} s late.`)
  return `It came ${late} s after its minute.`
}

await check('A reminder is answered with the app closed: the drink is saved, once', async () => {
  const due = await remindIn(3)
  forceStop()
  open()
  await see('Dashboard', { within: 60_000 })
  await planned(due)
  await close()
  return answer('+250 ml', { due, before: 0, amount: 250 })
})

await check('After "Force stop" the next reminder comes once the app was open again, and the second button works', async () => {
  const due = await remindIn(4)
  open()
  await see('Dashboard', { within: 60_000 })
  await planned(due)
  forceStop()
  expect('Alarms after a force stop', alarms(), 0)
  open()
  await see('Dashboard', { within: 60_000 })
  await planned(due)
  await close()
  return answer('+500 ml', { due, before: 1, amount: 500 })
})

await check('Without a connection a tick is kept, also when the app is closed, and saved once later', async () => {
  await tab('habits', 'Habits')
  const [habit] = await account.rows('habits', 'name=eq.Stretch')
  const ticks = () => account.rows('habit_logs', `habit_id=eq.${habit.id}`)
  await scrollTo('Complete Stretch')
  online(false)
  await sleep(3000)
  await tap('Complete Stretch')
  await see(/1 change is waiting to be saved/, { within: 90_000 })
  await close()
  expect('Ticks in the database meanwhile', (await ticks()).length, 0)
  online(true)
  await sleep(5000)
  open('habits')
  await until('the tick is in the database', async () => (await ticks()).length === 1, { within: 120_000 })
  await gone(/waiting to be saved|Saving 1 change/, { within: 60_000 })
  expect('Ticks in the database', (await ticks()).length, 1)
}).finally(() => online(true))

await check('A reminder that did not come, because the phone had stopped the app, is told, with the way to the phone\'s settings', async () => {
  const due = await remindIn(5)
  forceStop()
  open()
  await see('Dashboard', { within: 60_000 })
  await planned(due)
  forceStop()
  clockAhead(30)
  open()
  await see('Dashboard', { within: 60_000 })
  let turn = 0
  const told = async () => { // the message waits for the next page: it does not push down the one in use
    open(turn++ % 2 ? 'planner' : 'habits')
    await sleep(3000)
    return (await screen()).some((n) => n.text === '1 reminder did not come')
  }
  await until(async () => `No page tells of the reminder. The screen shows: ${wordsOf(await screen()).join(' | ').slice(0, 900)}`, told, { within: 90_000 })
  picture('reminder-did-not-come')
  await tap('What to do')
  await scrollTo('Open phone settings')
  await tap('Open phone settings')
  await see(/^force stop$/i) // Android's page about the app
  await home()
}).finally(() => clockAhead(0))

await check('An unexpected error leaves the app open, says so, and is written down', async () => {
  open('module/fault') // e2e/fault-page.tsx: only this build has it
  await see('Break a tap')
  const before = running().join()
  await tap('Break a tap')
  await see('Something went wrong')
  await tap(/^ok$/i)
  await tap('Break a promise') // the page is as it was; this one is only written down
  await tap('Break the page')
  await see(/^This page hit an unexpected error/)
  picture('page-that-broke')
  await tap('Try again')
  await see('Break the page')
  expect('The app that runs', running().join(), before)
  await until(() => `Not all three errors are in the database: ${errorsTold().join(' | ')}`, () => ['in a tap', 'in a promise', 'while it was drawn'].every((how) => errorsTold().some((line) => line.startsWith(`The fault page broke ${how} · (app)/module/fault · phone `))))
  await sleep(1500) // the log is cut at a whole second
  clearLog() // these three were meant to be
  await home()
})

await check('How fast it opens (told, not judged: an emulator is not a phone)', async () => {
  const times = []
  for (let i = 0; i < 3; i++) {
    await close()
    const said = shell(`am start -W -n ${APP}/.MainActivity`)
    times.push(Number(/TotalTime: (\d+)/.exec(said)?.[1]))
    await see('Dashboard')
  }
  return `First frame after ${times.join(', ')} ms.`
})

// The last one: a change of the text size makes Android draw everything again, its home screen too, and that can come in the way of what is opened next.
await check('With the largest text nothing lies on something else', async () => {
  shell('settings put system font_scale 1.3')
  await everyPage('pages-large-text', overlaps)
}).finally(() => ask('settings put system font_scale 1.0'))
await home()

const failed = results.filter((r) => !r.ok)
const table = ['| | Check | Seconds |', '|---|---|---|', ...results.map((r) => `| ${r.ok ? '✅' : '❌'} | ${r.name} | ${r.seconds} |`)].join('\n')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### The phone app on Android ${shell('getprop ro.build.version.release')}\n\n${table}\n`)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`)
process.exit(failed.length ? 1 : 0)

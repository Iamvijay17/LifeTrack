// Uses the release build of the phone app on a real Android (an emulator), the way a person does, and looks in the database what arrived there.
// Started by .github/workflows/phone.yml. What it needs and what it covers: README.md here.
import { appendFileSync } from 'node:fs'
import { newAccount } from './backend.mjs'
import { addSample } from './sample.mjs'
import { APP, ask, clear, clearLog, close, crashes, forceStop, gone, home, notified, online, open, picture, screen, scrollTo, see, shade, shell, sleep, tap, type, until, wordsOf } from './device.mjs'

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
await account.settings({ timezone, water_goal_ml: 3000 })
const sampleRows = await addSample(account, today)
console.log(`An account in ${timezone} (now ${local().slice(11, 16)}) with ${sampleRows} rows of sample data.`)

const drinksBefore = (await account.rows('water_logs')).length
const drinks = async () => (await account.rows('water_logs', 'order=created_at')).slice(drinksBefore)

shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`)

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
  'module/calendar': 'Calendar', 'module/goals': 'Goals & Milestones', 'module/learning': 'Career & Learning', 'module/focus': 'Focus Timer', 'module/jobs': 'Job Switch',
  'module/fitness': 'Gym & Fitness', 'module/health': 'Sleep & Health', 'module/nutrition': 'Food & Nutrition', 'module/notes': 'Notes & Journal', 'module/time': 'Time Audit',
  'module/routines': 'Routines', 'module/then-now': 'Then vs Now', 'module/analytics': 'Analytics', 'module/notifications': 'Notifications', 'module/search': 'Search',
  'module/settings': 'Settings', 'module/security': 'Security & Privacy', 'module/health-connect': 'Health Connect', 'module/app-update': 'App updates', help: 'Help & Support',
  'sync-check': 'Account & sync check', planner: 'Planner', habits: 'Habits', finance: 'Finance', more: 'More',
}
const WRONG = /\bNaN\b|\bundefined\b|\[object |Invalid Date|Something went wrong|Could not load|Unmatched Route|doesn.t exist/i
await check(`Every page opens and shows its data (${Object.keys(PAGES).length} pages)`, async () => {
  const faults = []
  for (const [link, title] of Object.entries(PAGES)) {
    open(link)
    try {
      await see(title)
      await sleep(1200)
      const read = new Set()
      for (let part = 0; part < 3; part++) {
        for (const w of wordsOf(await screen())) read.add(w)
        shell('input swipe 500 1500 500 700 250')
        await sleep(500)
      }
      const wrong = [...read].filter((w) => WRONG.test(w))
      if (wrong.length) faults.push(`${title}: ${wrong.join(' | ')}`)
      console.log(`       ${title}: ${[...read].slice(0, 60).join(' | ').slice(0, 900)}`)
    } catch (e) {
      picture(`page-${link.replace(/\W/g, '-')}`)
      faults.push(`${title}: ${e.message}`)
    }
  }
  if (faults.length) throw new Error(faults.join('\n'))
})

await check('A habit is made and ticked, and the tick is taken back', async () => {
  open('habits')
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
  open('planner')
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
const remindAt = async (times) => {
  const [{ habit_prefs }] = await account.rows('user_settings')
  const item = { id: 'drinks', type: 'water', on: true, question: QUESTION, values: [250, 500], skip: true, schedule: { mode: 'times', times }, days: [0, 1, 2, 3, 4, 5, 6] }
  await account.settings({ habit_prefs: { ...habit_prefs, quick_logs: [item] } })
}
/** The reminders Android will show at their time, with or without the app. */
const alarms = () => ask('dumpsys alarm').split('Alarm{').slice(1).filter((a) => a.slice(0, 700).includes(APP) && a.slice(0, 700).includes('expo.modules.notifications')).length
const answered = async (button, before) => {
  await until('the reminder came', () => notified(QUESTION), { within: 10 * 60_000, every: 3000 })
  await close() // showing the reminder has started a part of the app: end it again, so that the tap finds nothing running
  await shade(true)
  if (!(await screen()).some((n) => n.text === button)) await tap(/^Expand/).catch(() => {})
  await tap(button)
  await until(`${button} is in the database`, async () => (await drinks()).length > before, { within: 60_000 })
  await sleep(10_000)
  await shade(false)
  const now = await drinks()
  expect('Drinks after one tap', now.length - before, 1)
  return now.at(-1).amount_ml
}

await check('A reminder is answered with the app closed: the drink is saved, once', async () => {
  await remindAt([local(4).slice(11, 16)])
  forceStop()
  open()
  await see('Dashboard', { within: 60_000 })
  await until('the reminder is planned', () => alarms() > 0, { within: 60_000 })
  await close()
  expect('Millilitres saved', await answered('+250 ml', 0), 250)
})

await check('After "Force stop" the next reminder comes once the app was open again, and the second button works', async () => {
  await remindAt([local(6).slice(11, 16)])
  open()
  await see('Dashboard', { within: 60_000 })
  await sleep(5000)
  forceStop()
  expect('Alarms after a force stop', alarms(), 0)
  open()
  await see('Dashboard', { within: 60_000 })
  await until('the reminder is planned again', () => alarms() > 0, { within: 60_000 })
  await close()
  expect('Millilitres saved', await answered('+500 ml', 1), 500)
})

await check('Without a connection a tick is kept, also when the app is closed, and saved once later', async () => {
  open('habits')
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
await home()

const failed = results.filter((r) => !r.ok)
const table = ['| | Check | Seconds |', '|---|---|---|', ...results.map((r) => `| ${r.ok ? '✅' : '❌'} | ${r.name} | ${r.seconds} |`)].join('\n')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### The phone app on Android ${shell('getprop ro.build.version.release')}\n\n${table}\n`)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`)
process.exit(failed.length ? 1 : 0)

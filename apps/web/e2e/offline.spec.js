import { test, expect } from '@playwright/test'
import { register, addTask } from './helpers'

// The connection really goes away here, and the browser's own database, encryption, locks and channel between tabs are at work: jsdom has none of them.
// In DEV mode the account is in localStorage: reading it shows what has arrived, writing it is what another device did meanwhile.
const LATER = { timeout: 20_000 }
const readAccount = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('lifetrack-dev:db:')))) ?? {})
const changeElsewhere = (page, title, patch) =>
  page.evaluate(
    ([title, patch]) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('lifetrack-dev:db:'))
      const db = JSON.parse(localStorage.getItem(key))
      const task = db.tasks.find((t) => t.title === title)
      Object.assign(task, patch, { updated_at: new Date().toISOString() })
      localStorage.setItem(key, JSON.stringify(db))
    },
    [title, patch],
  )
const arrived = async (page) => ((await readAccount(page)).tasks ?? []).map((t) => `${t.title}: ${t.status}`).sort()
const pill = (page) => page.getByTestId('sync-pill')
const waits = (page, n) => expect(pill(page)).toHaveText(new RegExp(`^Offline · ${n} saved`))
const isOffline = (page) => expect(pill(page)).toHaveAttribute('data-state', 'offline', LATER)
const allSent = (page) => expect(pill(page)).toHaveCount(0, LATER)

/** A new account on the Planner, with its default topics and exercises saved: without a connection they would wait too. */
async function open(page) {
  await register(page)
  await expect.poll(async () => (await readAccount(page)).user_settings?.[0]?.defaults_seeded, LATER).toBe(true)
  await page.goto('/planner')
  await expect(page.getByText('Nothing planned for this day')).toBeVisible(LATER)
}

test('what is added and ticked without a connection arrives once it is back', async ({ page, context }) => {
  await open(page)
  await addTask(page, 'Made online')
  await context.setOffline(true)
  await isOffline(page)
  await addTask(page, 'Made offline')
  await page.getByRole('button', { name: 'Complete "Made online"' }).click()
  await waits(page, 2)
  expect(await arrived(page)).toEqual(['Made online: pending'])
  await context.setOffline(false)
  await allSent(page)
  expect(await arrived(page)).toEqual(['Made offline: pending', 'Made online: done'])
})

test('it is still there when the page was closed before the connection came back', async ({ page }) => {
  // The page itself has to load again, so only the app is told that there is no connection.
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => sessionStorage.getItem('test:offline') !== '1' }),
  )
  const connection = (on) =>
    page.evaluate((on) => {
      sessionStorage.setItem('test:offline', on ? '0' : '1')
      window.dispatchEvent(new Event(on ? 'online' : 'offline'))
    }, on)
  await open(page)
  await connection(false)
  await isOffline(page)
  await addTask(page, 'Made offline')
  await waits(page, 1)
  await page.reload()
  await waits(page, 1)
  await expect(page.getByText('Made offline', { exact: true })).toBeVisible(LATER)
  expect(await arrived(page)).toEqual([])
  await connection(true)
  await allSent(page)
  expect(await arrived(page)).toEqual(['Made offline: pending'])
})

test('what the header calls saved is still there when the page is closed at that very moment', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => sessionStorage.getItem('test:offline') !== '1' }),
  )
  await open(page)
  await page.evaluate(() => {
    sessionStorage.setItem('test:offline', '1')
    window.dispatchEvent(new Event('offline'))
  })
  await isOffline(page)
  // The page itself reloads as soon as it says so: the test would always be some milliseconds late.
  await page.evaluate(() => {
    const seen = new MutationObserver(() => {
      if (!/1 saved/.test(document.querySelector('[data-testid=sync-pill]')?.textContent ?? '')) return
      seen.disconnect()
      sessionStorage.setItem('test:reloaded', '1')
      window.location.reload()
    })
    seen.observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await page.getByRole('button', { name: /New task/ }).click()
  await page.getByLabel('Title').fill('Made offline')
  await page.getByRole('button', { name: 'Add task' }).click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('test:reloaded')).catch(() => null), LATER).toBe('1')
  await waits(page, 1)
  await expect(page.getByText('Made offline', { exact: true })).toBeVisible(LATER)
})

test('the same field changed on two devices: the person chooses, and what only one of them changed is kept', async ({ page, context }) => {
  await open(page)
  await addTask(page, 'Call the bank')
  await context.setOffline(true)
  await isOffline(page)
  await page.getByRole('button', { name: /^Actions/ }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  await page.getByLabel('Title').fill('Call the bank before noon')
  await page.getByRole('button', { name: /Save/ }).last().click()
  await waits(page, 1)
  await changeElsewhere(page, 'Call the bank', { title: 'Call the bank tomorrow', notes: 'from the phone' })
  await context.setOffline(false)
  await expect(pill(page)).toHaveAttribute('data-state', 'attention', LATER)
  await pill(page).click()
  await expect(page.getByRole('dialog').getByText('Call the bank tomorrow')).toBeVisible()
  await page.getByRole('button', { name: 'Save my choices' }).click()
  await allSent(page)
  expect((await readAccount(page)).tasks[0]).toMatchObject({ title: 'Call the bank before noon', notes: 'from the phone' })
})

test("two tabs know of each other's waiting changes, and each is sent once", async ({ context }) => {
  const a = await context.newPage()
  await open(a)
  const b = await context.newPage()
  await b.goto('/planner')
  await expect(b.getByText('Nothing planned for this day')).toBeVisible(LATER)
  await context.setOffline(true)
  await isOffline(a)
  await isOffline(b)
  await addTask(a, 'From tab A')
  await waits(b, 1)
  await addTask(b, 'From tab B')
  await waits(a, 2)
  await context.setOffline(false)
  await allSent(a)
  await allSent(b)
  expect(await arrived(a)).toEqual(['From tab A: pending', 'From tab B: pending'])
})

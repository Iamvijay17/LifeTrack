import { test, expect } from '@playwright/test'
import { register } from './helpers'

test.use({ serviceWorkers: 'allow' })

test('PWA: manifest is valid and installable assets exist; service worker registers', async ({ page, request }) => {
  await page.goto('/login')
  const href = await page.locator('link[rel=manifest]').getAttribute('href')
  const manifest = await (await request.get(href)).json()
  expect(manifest).toMatchObject({ name: 'LifeTrack', display: 'standalone', start_url: '/', theme_color: '#09090B' })
  for (const icon of manifest.icons) expect((await request.get('/' + icon.src)).ok()).toBeTruthy()
  expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  const sw = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration()
    return !!r || !!(await navigator.serviceWorker.ready)
  })
  expect(sw).toBe(true)
})

test('a release while something is being typed does not throw it away; the new version loads afterwards', async ({ page }) => {
  await register(page)
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true)
  await page.goto('/planner')
  await page.getByRole('button', { name: /New task/ }).click()
  await page.getByLabel('Title').fill('Half a thought')
  await page.evaluate(async () => {
    window.sameLoad = true // gone as soon as the page loads again
    // The next version: a worker under another address, which is also how a tab hears of an update that another tab started.
    const next = (await navigator.serviceWorker.register('/sw.js?next')).installing
    await new Promise((done) => next.addEventListener('statechange', () => next.state === 'activated' && done()))
  })
  await page.waitForTimeout(6_000) // longer than one look at whether the page is in use
  expect(await page.evaluate(() => window.sameLoad)).toBe(true)
  await expect(page.getByLabel('Title')).toHaveValue('Half a thought')

  await page.getByRole('button', { name: 'Add task' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true }) // the person goes to another tab
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect
    .poll(() => page.evaluate(() => window.sameLoad ?? 'loaded again').catch(() => null), { timeout: 20_000 })
    .toBe('loaded again')
  await expect(page.getByText('Half a thought', { exact: true })).toBeVisible({ timeout: 20_000 })
})

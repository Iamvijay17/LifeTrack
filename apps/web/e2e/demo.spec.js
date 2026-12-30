import { expect, test } from '@playwright/test'
import { addTask, register } from './helpers'

test('demo mode shows sample data, never mixes it with real data, and exit restores yours', async ({ page }) => {
  await register(page)
  await page.goto('/planner')
  await addTask(page, 'My real task')

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Start demo' }).click()
  await expect(page.getByTestId('demo-banner')).toBeVisible()

  // Navigate inside the app: a full page load would end the demo (it lives in this tab's memory).
  await page.getByRole('link', { name: 'Daily Planner' }).click()
  await expect(page.getByText('Review pull request for the billing service')).toBeVisible()
  await expect(page.getByText('My real task')).toHaveCount(0)

  // Delete-account is unavailable while the demo runs.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'System' }).click() // the group starts closed
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('button', { name: /Delete account/ })).toBeDisabled()

  await page.getByTestId('demo-banner').getByRole('button', { name: 'Exit demo' }).click()
  await expect(page.getByTestId('demo-banner')).toHaveCount(0)
  await page.getByRole('link', { name: 'Daily Planner' }).click()
  await expect(page.getByText('My real task')).toBeVisible()
  await expect(page.getByText('Review pull request for the billing service')).toHaveCount(0)
})

test('reloading the page ends the demo', async ({ page }) => {
  await register(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Start demo' }).click()
  await expect(page.getByTestId('demo-banner')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('demo-banner')).toHaveCount(0)
})

test('on a laptop and a tablet no Dashboard card is cut off, and the page does not show through the header', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await register(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Start demo' }).click()
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  const grid = page.getByTestId('widget-grid')
  await expect(grid.getByTestId('jobs-card').getByText('Interviews', { exact: true })).toBeAttached()
  // A long list (.lt-more) scrolls inside its card; the cards themselves have to fit.
  const cut = () =>
    grid
      .locator('[data-widget] .overflow-y-auto:not(.lt-more)')
      .evaluateAll((els) => els.filter((e) => e.scrollHeight - e.clientHeight > 1).map((e) => e.closest('[data-widget]').dataset.widget))
  for (const width of [820, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(cut, { message: `cards cut at ${width} px` }).toEqual([])
  }
  await page.evaluate(() => window.scrollTo(0, 400))
  await expect(page.locator('header.lt-glass')).toHaveCSS('backdrop-filter', /blur\(14px\)/) // the build once kept only the prefixed name
})
